import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowRight,
  Github,
  Group,
  MusicDoubleNote,
  Rain,
  Scissor,
  ShareIos,
  ShieldCheck,
  SmartphoneDevice,
  SoundHigh,
  Sparks,
  VideoCamera,
} from 'iconoir-react';
import { PWAInstallButton } from './PWAInstallButton';

interface Props {
  onLaunchApp: () => void;
  onLaunchStudio: () => void;
}

type SitePage = 'home' | 'terms' | 'privacy' | 'faq';

export function LandingWebsite({ onLaunchApp, onLaunchStudio }: Props) {
  const [page, setPage] = useState<SitePage>('home');
  const [qrSvg, setQrSvg] = useState('');

  useEffect(() => {
    const appUrl = `${window.location.origin}/app`;
    QRCode.toString(appUrl, {
      type: 'svg',
      margin: 1,
      width: 168,
      color: {
        dark: '#0A0A0C',
        light: '#F4F4F6',
      },
    })
      .then(setQrSvg)
      .catch(() => {});
  }, []);

  return (
    <div className="min-h-[100dvh] bg-[#0A0A0C] text-[#F4F4F6] flex flex-col">
      {/* Strict 3-Zone Top Bar — Website Only (No Player Chrome) */}
      <header className="sticky top-0 z-30 border-b border-white/8 bg-[#0A0A0C]/90 backdrop-blur-md pt-safe">
        <div className="h-16 px-4 sm:px-6 md:px-10 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setPage('home')}
            className="inline-flex items-center gap-2.5 text-base sm:text-lg font-display font-semibold tracking-tight text-[#F4F4F6] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img src="/logo-mark.png" alt="the hymn lab" className="w-7 h-7 object-contain" />
            the hymn lab
          </button>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#9494A0]">
            {([
              ['home', 'Install'],
              ['privacy', 'Privacy'],
              ['terms', 'Terms'],
              ['faq', 'FAQ'],
            ] as Array<[SitePage, string]>).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setPage(id)}
                className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  page === id ? 'text-[#F4F4F6]' : 'text-[#9494A0] hover:text-[#F4F4F6]'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={onLaunchApp}
              className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-medium hover:bg-[#f0e3cb] active:scale-95 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open App
              <ArrowRight width={14} height={14} />
            </button>
          </div>
        </div>

        {/* Compact mobile page links */}
        <nav className="md:hidden flex items-center gap-5 px-4 pb-2.5 text-xs font-medium overflow-x-auto no-scrollbar">
          {([
            ['home', 'Install'],
            ['privacy', 'Privacy'],
            ['terms', 'Terms'],
            ['faq', 'FAQ'],
          ] as Array<[SitePage, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setPage(id)}
              className={`whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer ${
                page === id ? 'text-[#E6D5B8]' : 'text-[#9494A0]'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 md:px-10 py-10 md:py-20">
        {page === 'home' && (
          <div className="space-y-20">
            {/* Hero: Install PWA + Launch App */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
              <div className="lg:col-span-7 space-y-6">
                <div className="text-xs text-[#E6D5B8]">
                  Moods of life · Open source · Zero ads
                </div>
                <h1 className="text-4xl md:text-6xl font-semibold tracking-tight leading-[1.06] text-[#F4F4F6]">
                  Install the hymn lab on your phone and listen anywhere.
                </h1>
                <p className="text-base text-[#9494A0] leading-relaxed max-w-xl">
                  This site is the home and install portal for <strong className="text-[#F4F4F6] font-medium">the hymn lab</strong>. Add the app to your Android or iOS home screen for full-screen background playback, or launch the web player directly.
                </p>
                <div className="pt-2 flex items-center gap-3 flex-wrap">
                  <PWAInstallButton />
                  <button
                    type="button"
                    onClick={onLaunchStudio}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1A1A20] border border-[#E6D5B8]/40 text-sm font-medium text-[#E6D5B8] hover:bg-[#E6D5B8] hover:text-[#0A0A0C] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Scissor width={16} height={16} />
                    Open Studio
                  </button>
                  <button
                    type="button"
                    onClick={onLaunchApp}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#121216] border border-white/15 text-sm font-medium text-[#F4F4F6] hover:border-[#E6D5B8]/50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Open Web Player
                    <ArrowRight width={16} height={16} />
                  </button>
                </div>
              </div>

              <div className="lg:col-span-5 flex flex-col items-center">
                <div className="rounded-3xl bg-[#121216] border border-white/10 p-7 flex flex-col items-center text-center max-w-xs w-full">
                  <div className="p-3 rounded-2xl bg-[#F4F4F6]">
                    {qrSvg ? (
                      <div
                        className="w-40 h-40 [&>svg]:w-full [&>svg]:h-full"
                        dangerouslySetInnerHTML={{ __html: qrSvg }}
                      />
                    ) : (
                      <div className="w-40 h-40 flex items-center justify-center text-xs text-[#0A0A0C]">
                        Loading QR
                      </div>
                    )}
                  </div>
                  <div className="mt-4 text-sm font-semibold text-[#F4F4F6]">Scan to open on mobile</div>
                  <p className="mt-1 text-xs text-[#9494A0]">
                    Opens the standalone music player app directly at <span className="font-mono text-[#F4F4F6]/80">/app</span>
                  </p>
                </div>
              </div>
            </section>

            {/* Step-by-Step Install Instructions: Android & iOS */}
            <section className="space-y-6 pt-10 border-t border-white/8">
              <div>
                <h2 className="text-2xl font-semibold text-[#F4F4F6]">How to install the app</h2>
                <p className="mt-1 text-sm text-[#9494A0]">
                  No app store needed. Installs directly from your browser with zero tracking and minimal storage.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="rounded-2xl bg-[#121216] border border-white/8 p-6 space-y-4">
                  <div className="flex items-center gap-2.5 text-[#F4F4F6] font-semibold">
                    <SmartphoneDevice width={20} height={20} className="text-[#E6D5B8]" />
                    Android (Chrome / Edge / Brave)
                  </div>
                  <ol className="space-y-2.5 text-sm text-[#9494A0]">
                    <li><span className="font-mono text-xs text-[#E6D5B8] mr-2">01</span>Open this page in Chrome and tap <strong className="text-[#F4F4F6]">Install App</strong> above.</li>
                    <li><span className="font-mono text-xs text-[#E6D5B8] mr-2">02</span>Or tap the browser menu (three dots) and choose <strong className="text-[#F4F4F6]">Install app</strong> / <strong className="text-[#F4F4F6]">Add to Home screen</strong>.</li>
                    <li><span className="font-mono text-xs text-[#E6D5B8] mr-2">03</span>Launch from your home screen — it opens directly into the ad-free player.</li>
                  </ol>
                </div>

                <div className="rounded-2xl bg-[#121216] border border-white/8 p-6 space-y-4">
                  <div className="flex items-center gap-2.5 text-[#F4F4F6] font-semibold">
                    <ShareIos width={20} height={20} className="text-[#E6D5B8]" />
                    iPhone &amp; iPad (Safari)
                  </div>
                  <ol className="space-y-2.5 text-sm text-[#9494A0]">
                    <li><span className="font-mono text-xs text-[#E6D5B8] mr-2">01</span>Open this site in <strong className="text-[#F4F4F6]">Safari</strong> on iOS.</li>
                    <li><span className="font-mono text-xs text-[#E6D5B8] mr-2">02</span>Tap the <strong className="text-[#F4F4F6]">Share</strong> button in the bottom toolbar.</li>
                    <li><span className="font-mono text-xs text-[#E6D5B8] mr-2">03</span>Scroll down and select <strong className="text-[#F4F4F6]">Add to Home Screen</strong>, then tap <strong className="text-[#F4F4F6]">Add</strong>.</li>
                  </ol>
                </div>
              </div>
            </section>

            {/* Studio Lab Showcase */}
            <section className="space-y-6 pt-10 border-t border-white/8">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div className="space-y-1.5 max-w-2xl">
                  <div className="text-xs font-medium text-[#E6D5B8]">Studio Lab · Private Browser Editor</div>
                  <h2 className="text-2xl md:text-3xl font-semibold text-[#F4F4F6]">
                    Edit audio &amp; create lyric videos without leaving the app.
                  </h2>
                  <p className="text-sm text-[#9494A0] leading-relaxed">
                    Trim, split, apply live studio effects, auto-fetch synced captions, and export Reels or WAV tracks 100% locally on your device — zero uploads, zero watermarks forced, zero cost.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onLaunchStudio}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-sm font-semibold hover:bg-[#f0e3cb] active:scale-95 transition-all cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Scissor width={16} height={16} />
                  Open Studio Lab
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <div className="rounded-2xl bg-[#121216] border border-white/8 p-5 space-y-2.5">
                  <SoundHigh width={20} height={20} className="text-[#E6D5B8]" />
                  <h3 className="text-sm font-semibold text-[#F4F4F6]">Audio Editor &amp; FX</h3>
                  <p className="text-xs text-[#9494A0] leading-relaxed">
                    Trim, split &amp; cut, 14 presets (Slowed + Reverb, 8D Spatial, Underwater, Lo-Fi Tape, Reverse FX), EQ, high/low-pass filters, tape drive, chorus, tremolo, compressor, built-in rain/vinyl/tape layers, and 16-bit WAV export.
                  </p>
                </div>
                <div className="rounded-2xl bg-[#121216] border border-white/8 p-5 space-y-2.5">
                  <VideoCamera width={20} height={20} className="text-[#E6D5B8]" />
                  <h3 className="text-sm font-semibold text-[#F4F4F6]">Video Studio &amp; Elements</h3>
                  <p className="text-xs text-[#9494A0] leading-relaxed">
                    9:16, 4:5, 1:1 &amp; 16:9 exports with 14 film filters, RGB split, VHS scanlines, letterbox bars, 7 visualizers (incl. Vinyl &amp; Radial), snow/dust/light-leak elements, custom badges, animated captions, PNG snapshots &amp; JSON presets.
                  </p>
                </div>
                <div className="rounded-2xl bg-[#121216] border border-white/8 p-5 space-y-2.5">
                  <Sparks width={20} height={20} className="text-[#E6D5B8]" />
                  <h3 className="text-sm font-semibold text-[#F4F4F6]">Connected APIs &amp; YouTube Music</h3>
                  <p className="text-xs text-[#9494A0] leading-relaxed">
                    Auto-fetch synced lyrics from <strong className="text-[#F4F4F6] font-medium">LRCLIB</strong>, free soundtracks via <strong className="text-[#F4F4F6] font-medium">Audius</strong> &amp; <strong className="text-[#F4F4F6] font-medium">hearthis.at</strong>, album art from <strong className="text-[#F4F4F6] font-medium">MusicBrainz</strong>, and official <strong className="text-[#F4F4F6] font-medium">YouTube Music</strong> embed playback.
                  </p>
                </div>
              </div>
            </section>

            {/* What's Inside the App */}
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-10 border-t border-white/8">
              <div className="space-y-2">
                <MusicDoubleNote width={20} height={20} className="text-[#E6D5B8]" />
                <h3 className="text-sm font-semibold text-[#F4F4F6]">Full-Length Streaming</h3>
                <p className="text-xs text-[#9494A0] leading-relaxed">
                  Open-license Tamil &amp; English songs and 24/7 live radio via Audius, Radio Browser, hearthis.at &amp; Internet Archive, plus private folder uploads with MusicBrainz artwork.
                </p>
              </div>
              <div className="space-y-2">
                <Rain width={20} height={20} className="text-[#E6D5B8]" />
                <h3 className="text-sm font-semibold text-[#F4F4F6]">Ambient Mixer &amp; Lyrics</h3>
                <p className="text-xs text-[#9494A0] leading-relaxed">
                  Layer rain, vinyl crackle, wind, thunder, and warm drone underneath songs with synced `.lrc` lyrics.
                </p>
              </div>
              <div className="space-y-2">
                <Group width={20} height={20} className="text-[#E6D5B8]" />
                <h3 className="text-sm font-semibold text-[#F4F4F6]">Hear Together Rooms</h3>
                <p className="text-xs text-[#9494A0] leading-relaxed">
                  Synchronized live listening sessions with friends, shared queues, reactions, and QR invites.
                </p>
              </div>
              <div className="space-y-2">
                <ShieldCheck width={20} height={20} className="text-[#E6D5B8]" />
                <h3 className="text-sm font-semibold text-[#F4F4F6]">Zero Ads. Zero Cost.</h3>
                <p className="text-xs text-[#9494A0] leading-relaxed">
                  Built open-source by thxjude with no ad scripts, no telemetry, and full JSON backup portability.
                </p>
              </div>
            </section>
          </div>
        )}

        {page === 'privacy' && (
          <article className="max-w-2xl space-y-6">
            <h1 className="text-3xl font-semibold text-[#F4F4F6]">Privacy Policy</h1>
            <p className="text-xs text-[#9494A0]">Last updated: December 2026 · Developer: thxjude</p>
            <div className="space-y-4 text-sm text-[#9494A0] leading-relaxed">
              <p>
                <strong className="text-[#F4F4F6]">No ads or tracking:</strong> the hymn lab does not include ad networks, tracking pixels, behavioral profiling, or data-selling SDKs.
              </p>
              <p>
                <strong className="text-[#F4F4F6]">Local-first audio &amp; Studio Lab:</strong> Audio files you upload and projects you edit in Studio Lab (trim, FX, filters, captions, WAV/video export) are processed 100% locally inside your browser. Nothing is uploaded to our servers.
              </p>
              <p>
                <strong className="text-[#F4F4F6]">Optional cloud sync:</strong> If you voluntarily sign in to host a Hear Together room or publish a cloud playlist link, only lightweight metadata (display name, playlist title, track titles/URLs, room playback state) is stored in Supabase (PostgreSQL free tier) with Row-Level Security. You can leave rooms or sign out at any time.
              </p>
              <p>
                <strong className="text-[#F4F4F6]">Third-party open catalogs:</strong> When searching music, lyrics, or cover art inside the app, queries go directly from your browser to public APIs (Audius, hearthis.at, Radio Browser, Internet Archive, LRCLIB, and MusicBrainz) without passing through any ad intermediary.
              </p>
            </div>
          </article>
        )}

        {page === 'terms' && (
          <article className="max-w-2xl space-y-6">
            <h1 className="text-3xl font-semibold text-[#F4F4F6]">Terms of Use</h1>
            <p className="text-xs text-[#9494A0]">Open-source software provided as-is by thxjude</p>
            <div className="space-y-4 text-sm text-[#9494A0] leading-relaxed">
              <p>
                <strong className="text-[#F4F4F6]">Personal &amp; open-source use:</strong> the hymn lab is free, open-source software maintained for personal listening, playlist organization, and small community rooms.
              </p>
              <p>
                <strong className="text-[#F4F4F6]">Audio ownership &amp; copyright:</strong> You are responsible for ensuring you have the right to upload local audio files, paste direct audio stream links, or share playlists. Open catalog tracks streamed from Audius and Internet Archive remain subject to their respective artists&rsquo; and licenses&rsquo; terms.
              </p>
              <p>
                <strong className="text-[#F4F4F6]">Hear Together conduct:</strong> Room hosts control playback and queue moderation. Abuse, spam, or unlawful content inside shared room metadata is prohibited and may be removed.
              </p>
              <p>
                <strong className="text-[#F4F4F6]">No warranty:</strong> As a zero-budget open-source project, cloud room availability depends on free-tier daily quotas. Local playback, IndexedDB audio storage, ambient synthesis, and Zero-DB QR capsules remain available even when cloud quotas reset.
              </p>
            </div>
          </article>
        )}

        {page === 'faq' && (
          <article className="max-w-2xl space-y-6">
            <h1 className="text-3xl font-semibold text-[#F4F4F6]">Frequently Asked Questions</h1>
            <div className="divide-y divide-white/8 border-y border-white/8">
              <div className="py-5 space-y-1.5">
                <h2 className="text-sm font-semibold text-[#F4F4F6]">Are songs full-length?</h2>
                <p className="text-xs text-[#9494A0] leading-relaxed">
                  Yes. Discover streams full-length audio from free public catalogs (Audius, hearthis.at, and Internet Archive) with zero 30-second preview clips. For commercial copyrighted albums not on open networks, upload your own audio files privately into the Device Vault or paste a direct stream link.
                </p>
              </div>
              <div className="py-5 space-y-1.5">
                <h2 className="text-sm font-semibold text-[#F4F4F6]">Why are the website and music app separated?</h2>
                <p className="text-xs text-[#9494A0] leading-relaxed">
                  This website (<span className="font-mono">/</span>) focuses cleanly on installing the PWA, reading terms/privacy, and sharing the app. Opening the installed app (or visiting <span className="font-mono">/app</span>) takes you straight into the pure, distraction-free music player.
                </p>
              </div>
              <div className="py-5 space-y-1.5">
                <h2 className="text-sm font-semibold text-[#F4F4F6]">Does music keep playing when my screen locks?</h2>
                <p className="text-xs text-[#9494A0] leading-relaxed">
                  Yes. Installing the PWA registers native Media Session controls on both Android and iOS so you can play, pause, skip, and seek right from your lock screen.
                </p>
              </div>
              <div className="py-5 space-y-1.5">
                <h2 className="text-sm font-semibold text-[#F4F4F6]">How does Studio Lab export videos and audio for free?</h2>
                <p className="text-xs text-[#9494A0] leading-relaxed">
                  Studio Lab uses your browser&rsquo;s built-in Web Audio and Canvas MediaRecorder engines, so trimming, EQ/reverb effects, synced LRCLIB lyrics captions, filters, and MP4/WebM or WAV exports run privately on your device with zero server charges.
                </p>
              </div>
              <div className="py-5 space-y-1.5">
                <h2 className="text-sm font-semibold text-[#F4F4F6]">How do I share playlists from Spotify or Apple Music?</h2>
                <p className="text-xs text-[#9494A0] leading-relaxed">
                  Export your playlist as CSV, JSON, or M3U/M3U8, then open Add Music inside the player app to import it and share it as a Zero-DB QR Mood Capsule.
                </p>
              </div>
            </div>
          </article>
        )}
      </main>

      {/* Quiet Website Footer */}
      <footer className="border-t border-white/8 px-5 md:px-10 py-8">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#9494A0]">
          <div className="flex items-center gap-2">
            <span>the hymn lab</span>
            <span aria-hidden="true">·</span>
            <span>Developed by thxjude</span>
          </div>
          <div className="flex items-center gap-5">
            <button type="button" onClick={() => setPage('privacy')} className="hover:text-[#F4F4F6] cursor-pointer">Privacy</button>
            <button type="button" onClick={() => setPage('terms')} className="hover:text-[#F4F4F6] cursor-pointer">Terms</button>
            <button type="button" onClick={() => setPage('faq')} className="hover:text-[#F4F4F6] cursor-pointer">FAQ</button>
            <a
              href="https://github.com/thxjude/the-hymn-lab"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 hover:text-[#F4F4F6]"
            >
              <Github width={14} height={14} />
              GitHub
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
