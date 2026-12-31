import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Link,
  MusicDoubleNote,
  MusicNote,
  Pause,
  Play,
  Plus,
  Refresh,
  Search,
  User as UserIcon,
  Youtube,
} from 'iconoir-react';
import { Track } from '../types/music';
import {
  DISCOVER_PRESETS,
  discoverFullTracks,
  DiscoverPreset,
  fetchSearchSuggestions,
  ProviderFilter,
  SearchSuggestion,
} from '../lib/musicProviders';
import { createYouTubeTrackFromId, extractYouTubeId, isYouTubeConfigured } from '../lib/youtubeMusic';
import {
  buildSpotifyAuthorizeUrl,
  createSpotifyTrackFromEntity,
  disconnectSpotify,
  exchangeSpotifyCode,
  extractSpotifyEntity,
  getSpotifyRateStatus,
  getSpotifyRedirectUri,
  isSpotifyConfigured,
  isTrustedOAuthOrigin,
  loadSpotifySession,
  searchSpotifyTracks,
  SpotifyRateStatus,
  SpotifySession,
} from '../lib/spotify';
import { MOOD_MAP } from '../lib/moods';
import { formatTime } from '../lib/lrc';

interface Props {
  isOnline: boolean;
  currentTrackId: string | null;
  isPlaying: boolean;
  isBuffering?: boolean;
  savedTrackIds: Set<string>;
  onPlayTrack: (track: Track, list: Track[]) => void;
  onTogglePlay: () => void;
  onSaveTrack: (track: Track) => void;
}

function TrackThumb({ track, active }: { track: Track; active: boolean }) {
  const [imgFailed, setImgFailed] = useState(false);

  if (track.artworkUrl && !imgFailed) {
    return (
      <img
        src={track.artworkUrl}
        alt={`${track.title} artwork`}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`w-11 h-11 rounded-lg object-cover shrink-0 border ${
          active ? 'border-[#E6D5B8]' : 'border-white/10'
        }`}
      />
    );
  }

  return (
    <div
      className={`w-11 h-11 rounded-lg flex items-center justify-center shrink-0 border ${
        active ? 'bg-[#E6D5B8]/20 border-[#E6D5B8]' : 'bg-[#1A1A20] border-white/10'
      }`}
    >
      <img src="/logo-mark.png" alt="" className="w-5 h-5 object-contain opacity-80" />
    </div>
  );
}

const QUICK_SEARCHES = ['Tamil', 'Anirudh', 'A.R. Rahman', 'Ilaiyaraaja', 'Tamil lofi', 'English acoustic', 'Worship hymn'];

export function DiscoverView({
  isOnline,
  currentTrackId,
  isPlaying,
  isBuffering = false,
  savedTrackIds,
  onPlayTrack,
  onTogglePlay,
  onSaveTrack,
}: Props) {
  const [preset, setPreset] = useState<DiscoverPreset>('trending');
  const [provider, setProvider] = useState<ProviderFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [results, setResults] = useState<Track[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Autofill / Autocomplete dropdown state
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const [ytUrlInput, setYtUrlInput] = useState('');
  const [spotifyUrlInput, setSpotifyUrlInput] = useState('');
  const [spotifySession, setSpotifySession] = useState<SpotifySession | null>(() => loadSpotifySession());
  const [spotifyConnecting, setSpotifyConnecting] = useState(false);
  const [spotifyRate, setSpotifyRate] = useState<SpotifyRateStatus>(() => getSpotifyRateStatus());
  const spotifyPopupRef = useRef<Window | null>(null);
  const spotifyPollRef = useRef<number | null>(null);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  const stopSpotifyPolling = () => {
    if (spotifyPollRef.current !== null) {
      window.clearInterval(spotifyPollRef.current);
      spotifyPollRef.current = null;
    }
  };

  // Refresh Spotify per-user rate limit counter every second while on Spotify tab
  useEffect(() => {
    if (provider !== 'spotify') return;
    setSpotifyRate(getSpotifyRateStatus(spotifySession?.user?.id));
    const timer = window.setInterval(() => {
      setSpotifyRate(getSpotifyRateStatus(spotifySession?.user?.id));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [provider, spotifySession?.user?.id]);

  // Listen for strict same-origin Spotify PKCE popup callback
  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!spotifyPopupRef.current || event.source !== spotifyPopupRef.current) return;

      if (event.data?.type === 'OAUTH_PKCE_CODE' && typeof event.data.code === 'string') {
        stopSpotifyPolling();
        spotifyPopupRef.current = null;
        try {
          const session = await exchangeSpotifyCode(
            event.data.code,
            typeof event.data.state === 'string' ? event.data.state : null,
          );
          setSpotifySession(session);
          setSpotifyRate(getSpotifyRateStatus(session.user?.id));
          setErrorMsg(null);
          setRefreshTick((t) => t + 1);
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'Spotify authorization failed.');
        } finally {
          setSpotifyConnecting(false);
        }
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopSpotifyPolling();
        spotifyPopupRef.current = null;
        setSpotifyConnecting(false);
        setErrorMsg(
          typeof event.data.error === 'string'
            ? `Spotify sign-in cancelled: ${event.data.error}`
            : 'Spotify sign-in failed.',
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopSpotifyPolling();
    };
  }, []);

  // Close dropdown on outside click
  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  // Fast live autofill suggestions
  useEffect(() => {
    if (!dropdownOpen) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const list = await fetchSearchSuggestions(searchInput, controller.signal);
      setSuggestions(list);
      setHighlightIdx(-1);
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchInput, dropdownOpen]);

  // Fetch songs (first page resets, subsequent pages append)
  useEffect(() => {
    if (!isOnline) {
      setErrorMsg('You are offline. Reconnect to stream songs.');
      return;
    }

    const controller = new AbortController();
    const activePreset = DISCOVER_PRESETS.find((p) => p.id === preset) ?? DISCOVER_PRESETS[0];

    const run = async () => {
      if (page === 1) setLoading(true);
      else setLoadingMore(true);
      setErrorMsg(null);
      try {
        const q = submittedQuery.trim();
        if (provider === 'spotify') {
          if (!spotifySession) {
            setResults([]);
            setHasMore(false);
            setLoading(false);
            setLoadingMore(false);
            return;
          }
          const spQuery = q.length > 0 ? q : activePreset.query || 'chill music';
          const tracks = await searchSpotifyTracks(spQuery, 16, controller.signal);
          setResults(tracks);
          setHasMore(false);
          setSpotifyRate(getSpotifyRateStatus(spotifySession.user?.id));
          return;
        }
        const { tracks, hasMore: moreAvailable, partialError } = await discoverFullTracks({
          query: q.length > 0 ? q : activePreset.query,
          archiveQuery: q.length > 0 ? q : activePreset.archiveQuery,
          radioQuery: q.length > 0 ? q : activePreset.radioQuery,
          provider,
          page,
          signal: controller.signal,
        });
        setHasMore(moreAvailable);
        setResults((prev) => {
          if (page === 1) return tracks;
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...tracks.filter((x) => !seen.has(x.id))];
        });
        setErrorMsg(partialError);
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          if (provider === 'spotify') {
            setSpotifySession(loadSpotifySession());
            setSpotifyRate(getSpotifyRateStatus(spotifySession?.user?.id));
            setErrorMsg(err instanceof Error ? err.message : 'Spotify search failed.');
          } else {
            setErrorMsg('Could not reach music sources right now. Tap Refresh to try again.');
          }
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    };

    run();
    return () => controller.abort();
  }, [isOnline, page, preset, provider, refreshTick, spotifySession, submittedQuery]);

  const resetAndQuery = (nextQuery: string, nextPreset?: DiscoverPreset) => {
    const trimmed = nextQuery.trim();
    const spEntity = extractSpotifyEntity(trimmed);
    if (spEntity) {
      const spTrack = createSpotifyTrackFromEntity(spEntity);
      onPlayTrack(spTrack, [spTrack, ...results]);
      return;
    }
    const maybeYtId = extractYouTubeId(trimmed);
    if (maybeYtId && /^https?:\/\//i.test(trimmed)) {
      const ytTrack = createYouTubeTrackFromId(maybeYtId, 'YouTube Music Track');
      onPlayTrack(ytTrack, [ytTrack, ...results]);
      return;
    }
    if (nextPreset) setPreset(nextPreset);
    setPage(1);
    setSubmittedQuery(nextQuery);
  };

  const handlePlayYtUrl = () => {
    const ytId = extractYouTubeId(ytUrlInput);
    if (!ytId) return;
    const ytTrack = createYouTubeTrackFromId(ytId, 'YouTube Music Track');
    setYtUrlInput('');
    onPlayTrack(ytTrack, [ytTrack, ...results]);
  };

  const handlePlaySpotifyUrl = () => {
    const entity = extractSpotifyEntity(spotifyUrlInput);
    if (!entity) return;
    const spTrack = createSpotifyTrackFromEntity(entity);
    setSpotifyUrlInput('');
    onPlayTrack(spTrack, [spTrack, ...results]);
  };

  const handleConnectSpotify = async () => {
    if (!isSpotifyConfigured) {
      setErrorMsg('Add VITE_SPOTIFY_CLIENT_ID in your environment variables to enable Spotify sign-in.');
      return;
    }
    setErrorMsg(null);
    setSpotifyConnecting(true);
    try {
      const url = await buildSpotifyAuthorizeUrl();
      const popup = window.open(url, 'spotify_oauth_popup', 'width=520,height=720');
      if (!popup) {
        setSpotifyConnecting(false);
        setErrorMsg('Popup blocked — please allow popups to connect Spotify.');
        return;
      }
      spotifyPopupRef.current = popup;
      stopSpotifyPolling();
      spotifyPollRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        stopSpotifyPolling();
        spotifyPopupRef.current = null;
        setSpotifyConnecting(false);
      }, 500);
    } catch (err) {
      setSpotifyConnecting(false);
      setErrorMsg(err instanceof Error ? err.message : 'Could not open Spotify authorization.');
    }
  };

  const handleDisconnectSpotify = () => {
    disconnectSpotify();
    setSpotifySession(null);
    if (provider === 'spotify') setResults([]);
    setSpotifyRate(getSpotifyRateStatus());
  };

  const applySuggestion = (sug: SearchSuggestion) => {
    setDropdownOpen(false);
    if (sug.kind === 'song' && sug.track) {
      setSearchInput(sug.label);
      setSubmittedQuery(sug.label);
      onPlayTrack(sug.track, [sug.track, ...results.filter((r) => r.id !== sug.track!.id)]);
      return;
    }
    setSearchInput(sug.query);
    resetAndQuery(sug.query);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setDropdownOpen(true);
      setHighlightIdx((i) => (suggestions.length === 0 ? -1 : (i + 1) % suggestions.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => (suggestions.length === 0 ? -1 : (i - 1 + suggestions.length) % suggestions.length));
    } else if (e.key === 'Escape') {
      setDropdownOpen(false);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (dropdownOpen && highlightIdx >= 0 && suggestions[highlightIdx]) {
        applySuggestion(suggestions[highlightIdx]);
      } else {
        resetAndQuery(searchInput.trim());
        setDropdownOpen(false);
      }
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-[#F4F4F6]">
            Discover
          </h1>
          {!loading && results.length > 0 && (
            <span className="font-mono tabular-nums text-xs text-[#9494A0]">
              {results.length} songs
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            setPage(1);
            setRefreshTick((t) => t + 1);
          }}
          disabled={loading || !isOnline}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#121216] border border-white/10 text-xs text-[#9494A0] hover:text-[#F4F4F6] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          <Refresh width={14} height={14} />
          Refresh
        </button>
      </div>

      {/* Autofill Search Bar & Source Selector */}
      <div className="flex flex-col lg:flex-row gap-3">
        <div ref={searchWrapRef} className="relative flex-1">
          <Search
            width={16}
            height={16}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9494A0] pointer-events-none"
          />
          <input
            type="search"
            value={searchInput}
            onFocus={() => setDropdownOpen(true)}
            onChange={(e) => {
              const val = e.target.value;
              setSearchInput(val);
              setDropdownOpen(true);
              if (!val.trim()) resetAndQuery('');
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search Tamil, English, artists, or moods…"
            aria-label="Search songs with autofill"
            aria-expanded={dropdownOpen}
            autoComplete="off"
            className="w-full pl-10 pr-24 py-2.5 rounded-xl bg-[#121216] border border-white/10 text-sm text-[#F4F4F6] placeholder:text-[#9494A0]/60 focus:outline-none focus:border-[#E6D5B8]"
          />
          <button
            type="button"
            onClick={() => {
              resetAndQuery(searchInput.trim());
              setDropdownOpen(false);
            }}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 px-3 py-1.5 rounded-lg bg-[#1A1A20] text-xs font-medium text-[#E6D5B8] hover:bg-[#E6D5B8] hover:text-[#0A0A0C] transition-colors cursor-pointer"
          >
            Search
          </button>

          {/* Live Autofill Suggestions Dropdown */}
          {dropdownOpen && suggestions.length > 0 && (
            <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 max-h-[50dvh] overflow-y-auto rounded-xl bg-[#121216] border border-white/12 shadow-2xl divide-y divide-white/6">
              {suggestions.map((sug, idx) => {
                const highlighted = idx === highlightIdx;
                const Icon =
                  sug.kind === 'song' ? MusicNote : sug.kind === 'artist' ? UserIcon : Search;
                return (
                  <button
                    key={sug.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applySuggestion(sug)}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                      highlighted ? 'bg-[#1A1A20]' : 'hover:bg-[#1A1A20]/60'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-[#9494A0] shrink-0">
                        <Icon width={15} height={15} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm text-[#F4F4F6] truncate">{sug.label}</div>
                        <div className="text-[11px] text-[#9494A0] truncate">{sug.subtitle}</div>
                      </div>
                    </div>
                    {sug.kind === 'song' && (
                      <span className="text-[11px] text-[#E6D5B8] shrink-0">Play</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#121216] border border-white/8 overflow-x-auto no-scrollbar">
          {([
            ['all', 'All Sources'],
            ['audius', 'Audius'],
            ['youtube', 'YouTube Music'],
            ['spotify', 'Spotify'],
            ['radio', 'Live Radio'],
            ['hearthis', 'hearthis.at'],
            ['archive', 'Open Archive'],
          ] as Array<[ProviderFilter, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setPage(1);
                setProvider(id);
              }}
              className={`px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                provider === id
                  ? 'bg-[#1A1A20] text-[#F4F4F6]'
                  : 'text-[#9494A0] hover:text-[#F4F4F6]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Presets + Quick Searches */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {DISCOVER_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setSearchInput('');
                resetAndQuery('', p.id);
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                preset === p.id && !submittedQuery
                  ? 'bg-[#E6D5B8] text-[#0A0A0C]'
                  : 'bg-[#121216] border border-white/10 text-[#9494A0] hover:text-[#F4F4F6]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-xs text-[#9494A0] overflow-x-auto no-scrollbar pb-0.5">
          <span className="shrink-0">Try:</span>
          {QUICK_SEARCHES.map((term) => (
            <button
              key={term}
              type="button"
              onClick={() => {
                setSearchInput(term);
                resetAndQuery(term);
                setDropdownOpen(false);
              }}
              className="hover:text-[#E6D5B8] underline decoration-white/15 hover:decoration-[#E6D5B8] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {term}
            </button>
          ))}
        </div>
      </div>

      {provider === 'youtube' && (
        <div className="rounded-xl bg-[#121216] border border-white/10 p-3.5 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-medium text-[#F4F4F6]">
            <Youtube width={16} height={16} className="text-[#E6D5B8]" />
            Official YouTube Music Embed Player
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Link width={14} height={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9494A0] pointer-events-none" />
              <input
                type="url"
                value={ytUrlInput}
                onChange={(e) => setYtUrlInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handlePlayYtUrl()}
                placeholder="Paste any YouTube or YouTube Music link to play inside the app…"
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0A0A0C] border border-white/10 text-xs text-[#F4F4F6] focus:outline-none focus:border-[#E6D5B8]"
              />
            </div>
            <button
              type="button"
              onClick={handlePlayYtUrl}
              disabled={!extractYouTubeId(ytUrlInput)}
              className="px-4 py-2 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-semibold hover:bg-[#f0e3cb] disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              Play Link
            </button>
          </div>
          {!isYouTubeConfigured && (
            <p className="text-[11px] text-[#9494A0] leading-relaxed">
              Paste any <span className="font-mono text-[#F4F4F6]/80">music.youtube.com</span> or <span className="font-mono text-[#F4F4F6]/80">youtu.be</span> link above to listen right away. Add <span className="font-mono text-[#F4F4F6]/80">VITE_YOUTUBE_API_KEY</span> in your Render environment variables to enable live YouTube Music search here.
            </p>
          )}
        </div>
      )}

      {provider === 'spotify' && (
        <div className="rounded-xl bg-[#121216] border border-white/10 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-[#F4F4F6]">
              <MusicDoubleNote width={16} height={16} className="text-[#E6D5B8]" />
              <span>Spotify Embed Player</span>
              <span className="font-mono tabular-nums text-[10px] text-[#9494A0] border border-white/10 rounded px-1.5 py-0.5">
                {spotifyRate.remainingMinute}/{spotifyRate.limitMinute} req · 1m
                {spotifyRate.retryAfterSec > 0 ? ` · wait ${spotifyRate.retryAfterSec}s` : ''}
              </span>
            </div>

            {spotifySession ? (
              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-[#E6D5B8] truncate max-w-[160px]">
                  {spotifySession.user?.displayName || 'Connected'}
                </span>
                <button
                  type="button"
                  onClick={handleDisconnectSpotify}
                  className="px-2.5 py-1 rounded-md border border-white/12 text-[#9494A0] hover:text-[#F4F4F6] cursor-pointer"
                >
                  Disconnect
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleConnectSpotify}
                disabled={spotifyConnecting}
                className="px-3.5 py-1.5 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-[11px] font-semibold hover:bg-[#f0e3cb] disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {spotifyConnecting ? 'Connecting…' : 'Connect Spotify'}
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Link width={14} height={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9494A0] pointer-events-none" />
              <input
                type="url"
                value={spotifyUrlInput}
                onChange={(e) => setSpotifyUrlInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handlePlaySpotifyUrl()}
                placeholder="Paste any Spotify track, album, or playlist link…"
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0A0A0C] border border-white/10 text-xs text-[#F4F4F6] focus:outline-none focus:border-[#E6D5B8]"
              />
            </div>
            <button
              type="button"
              onClick={handlePlaySpotifyUrl}
              disabled={!extractSpotifyEntity(spotifyUrlInput)}
              className="px-4 py-2 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-semibold hover:bg-[#f0e3cb] disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              Play Link
            </button>
          </div>

          <p className="text-[11px] text-[#9494A0] leading-relaxed">
            {isSpotifyConfigured ? (
              <>
                Rate-limited per user ({spotifyRate.limitMinute}/min, {spotifyRate.limitHour}/hr, {spotifyRate.remainingHour} left this hour). Paste any Spotify link above to play immediately.
              </>
            ) : (
              <>
                Paste any <span className="font-mono text-[#F4F4F6]/80">open.spotify.com</span> link above to play immediately. To enable Spotify search, add <span className="font-mono text-[#F4F4F6]/80">VITE_SPOTIFY_CLIENT_ID</span> and register callback{' '}
                <span className="font-mono text-[#F4F4F6]/80 break-all">{getSpotifyRedirectUri()}</span>.
              </>
            )}
          </p>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-amber-400/20 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-100">
          {errorMsg}
        </div>
      )}

      {/* Results List */}
      {loading ? (
        <div className="divide-y divide-white/6 border-y border-white/8">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="py-3.5 px-2 flex items-center gap-3.5 animate-pulse">
              <div className="w-11 h-11 rounded-lg bg-[#121216]" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-48 rounded bg-[#121216]" />
                <div className="h-3 w-32 rounded bg-[#121216]" />
              </div>
              <div className="h-3 w-10 rounded bg-[#121216]" />
            </div>
          ))}
        </div>
      ) : results.length === 0 ? (
        <div className="rounded-2xl border border-white/8 bg-[#121216]/50 p-12 text-center space-y-3">
          <MusicDoubleNote width={28} height={28} className="mx-auto text-[#9494A0]" />
          <p className="text-sm text-[#9494A0]">
            {provider === 'spotify' && !spotifySession
              ? 'Connect your Spotify account above to search tracks, or paste any Spotify link to play right away.'
              : `No full-length tracks found for “${submittedQuery || preset}”. Try another artist or mood.`}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-white/6 border-y border-white/8">
          {results.map((track) => {
            const active = currentTrackId === track.id;
            const saved = savedTrackIds.has(track.id);
            return (
              <div
                key={track.id}
                className="group py-3 px-2 flex items-center justify-between gap-4 hover:bg-white/[0.03] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => (active ? onTogglePlay() : onPlayTrack(track, results))}
                  className="flex items-center gap-3.5 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="relative shrink-0">
                    <TrackThumb track={track} active={active} />
                    <span
                      className={`absolute inset-0 rounded-lg bg-black/55 flex items-center justify-center transition-opacity ${
                        active ? 'opacity-100 text-[#E6D5B8]' : 'opacity-0 group-hover:opacity-100 text-[#F4F4F6]'
                      } ${active && isBuffering ? 'animate-pulse' : ''}`}
                    >
                      {active && isPlaying ? <Pause width={17} height={17} /> : <Play width={17} height={17} />}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-sm font-medium truncate ${
                        active ? 'text-[#E6D5B8]' : 'text-[#F4F4F6]'
                      }`}
                    >
                      {track.title}
                    </div>
                    <div className="text-xs text-[#9494A0] truncate">
                      {track.artist}
                      <span aria-hidden="true"> · </span>
                      {MOOD_MAP[track.mood]?.label || track.mood}
                      <span aria-hidden="true"> · </span>
                      {track.provider === 'archive'
                        ? 'Open Archive'
                        : track.provider === 'youtube'
                          ? 'YouTube Music'
                          : track.provider === 'spotify'
                            ? 'Spotify'
                            : track.provider === 'radio'
                              ? 'Live Radio'
                              : track.provider === 'hearthis'
                                ? 'hearthis.at'
                                : 'Audius'}
                    </div>
                  </div>
                </button>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span
                    className={`font-mono tabular-nums text-[11px] hidden xs:inline ${
                      track.isLiveStream ? 'text-[#E6D5B8]' : 'text-[#9494A0]'
                    }`}
                  >
                    {track.isLiveStream ? 'LIVE' : track.duration > 0 ? formatTime(track.duration) : 'Full'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onSaveTrack(track)}
                    title={saved ? 'Saved in Library' : 'Save to Library'}
                    aria-label={saved ? 'Saved in Library' : `Save ${track.title} to Library`}
                    className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border transition-colors active:scale-95 cursor-pointer ${
                      saved
                        ? 'border-[#E6D5B8]/40 text-[#E6D5B8] bg-[#E6D5B8]/10'
                        : 'border-white/10 text-[#9494A0] hover:text-[#F4F4F6] hover:border-white/25'
                    }`}
                  >
                    {saved ? <Check width={16} height={16} /> : <Plus width={16} height={16} />}
                  </button>
                </div>
              </div>
            );
          })}
          {hasMore && (
            <div className="py-6 flex justify-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => setPage((p) => p + 1)}
                className="px-6 py-2.5 rounded-xl bg-[#121216] border border-white/12 text-xs font-medium text-[#F4F4F6] hover:border-[#E6D5B8]/50 hover:text-[#E6D5B8] transition-colors disabled:opacity-50 cursor-pointer"
              >
                {loadingMore ? 'Loading more songs…' : 'Load More Songs'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
