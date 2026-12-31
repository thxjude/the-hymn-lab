import { MoodId, Track } from '../types/music';
import { MOOD_MAP } from './moods';

/**
 * Secret-Free Public-Client Spotify Integration (Authorization Code + PKCE S256)
 * - Zero client secrets stored anywhere — safe for static Vite/Render hosting & AI Studio preview.
 * - Per-user sliding-window rate limiter persisted in localStorage (minute + hour caps,
 *   minimum request spacing, automatic HTTP 429 Retry-After cooldown, and short search cache).
 * - Official Spotify Embed playback works even before connecting an API account (paste any link).
 */

const SPOTIFY_CLIENT_ID =
  (import.meta.env.VITE_SPOTIFY_CLIENT_ID as string | undefined)?.trim() || '';

const SPOTIFY_AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_API_BASE = 'https://api.spotify.com/v1';

// Minimal scopes: identity, Premium status check, and optional Web Playback / connect control
const SPOTIFY_SCOPES = 'user-read-private user-read-email streaming user-read-playback-state';

const SESSION_KEY = 'hymnlab_spotify_session_v1';
const PKCE_KEY = 'hymnlab_spotify_pkce_v1';
const RATE_KEY_PREFIX = 'hymnlab_spotify_rl_v1_';

export const SPOTIFY_RATE_LIMIT = {
  perMinute: 12,
  perHour: 100,
  minSpacingMs: 700,
  searchCacheTtlMs: 2 * 60 * 1000,
} as const;

export const isSpotifyConfigured = Boolean(SPOTIFY_CLIENT_ID);

export interface SpotifyUserProfile {
  id: string;
  displayName: string;
  product?: string;
}

export interface SpotifySession {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  user?: SpotifyUserProfile;
}

export interface SpotifyRateStatus {
  usedMinute: number;
  limitMinute: number;
  remainingMinute: number;
  usedHour: number;
  limitHour: number;
  remainingHour: number;
  retryAfterSec: number;
}

interface StoredRateWindow {
  timestamps: number[];
  cooldownUntil: number;
  lastCallAt: number;
}

const searchCache = new Map<string, { expiresAt: number; tracks: Track[] }>();

export function getSpotifyRedirectUri(): string {
  return `${window.location.origin}/auth-callback.html`;
}

export function isTrustedOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomBase64Url(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(digest));
}

// --- Session Storage ---

export function loadSpotifySession(): SpotifySession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SpotifySession;
    if (!parsed || typeof parsed.accessToken !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveSpotifySession(session: SpotifySession | null) {
  try {
    if (!session) {
      localStorage.removeItem(SESSION_KEY);
      return;
    }
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage quota errors
  }
}

export function disconnectSpotify() {
  saveSpotifySession(null);
  searchCache.clear();
}

// --- Per-User Rate Limiter ---

function getRateBucketKey(userId?: string): string {
  const id = userId || loadSpotifySession()?.user?.id || 'anon';
  return `${RATE_KEY_PREFIX}${id}`;
}

function loadRateWindow(userId?: string): StoredRateWindow {
  try {
    const raw = localStorage.getItem(getRateBucketKey(userId));
    if (!raw) return { timestamps: [], cooldownUntil: 0, lastCallAt: 0 };
    const parsed = JSON.parse(raw) as Partial<StoredRateWindow>;
    return {
      timestamps: Array.isArray(parsed.timestamps)
        ? parsed.timestamps.filter((n) => typeof n === 'number' && Number.isFinite(n))
        : [],
      cooldownUntil: typeof parsed.cooldownUntil === 'number' ? parsed.cooldownUntil : 0,
      lastCallAt: typeof parsed.lastCallAt === 'number' ? parsed.lastCallAt : 0,
    };
  } catch {
    return { timestamps: [], cooldownUntil: 0, lastCallAt: 0 };
  }
}

function saveRateWindow(windowData: StoredRateWindow, userId?: string) {
  try {
    localStorage.setItem(getRateBucketKey(userId), JSON.stringify(windowData));
  } catch {
    // ignore
  }
}

export function getSpotifyRateStatus(userId?: string): SpotifyRateStatus {
  const now = Date.now();
  const win = loadRateWindow(userId);
  const oneHourAgo = now - 60 * 60 * 1000;
  const oneMinAgo = now - 60 * 1000;

  const recentHour = win.timestamps.filter((t) => t > oneHourAgo);
  const recentMin = recentHour.filter((t) => t > oneMinAgo);

  let retryMs = Math.max(0, win.cooldownUntil - now);
  if (retryMs === 0 && recentMin.length >= SPOTIFY_RATE_LIMIT.perMinute) {
    const oldestMin = Math.min(...recentMin);
    retryMs = Math.max(0, oldestMin + 60 * 1000 - now);
  } else if (retryMs === 0 && recentHour.length >= SPOTIFY_RATE_LIMIT.perHour) {
    const oldestHour = Math.min(...recentHour);
    retryMs = Math.max(0, oldestHour + 60 * 60 * 1000 - now);
  }

  return {
    usedMinute: recentMin.length,
    limitMinute: SPOTIFY_RATE_LIMIT.perMinute,
    remainingMinute: Math.max(0, SPOTIFY_RATE_LIMIT.perMinute - recentMin.length),
    usedHour: recentHour.length,
    limitHour: SPOTIFY_RATE_LIMIT.perHour,
    remainingHour: Math.max(0, SPOTIFY_RATE_LIMIT.perHour - recentHour.length),
    retryAfterSec: Math.ceil(retryMs / 1000),
  };
}

function consumeRateSlot(userId?: string): { ok: true } | { ok: false; retryAfterSec: number; message: string } {
  const now = Date.now();
  const win = loadRateWindow(userId);
  const oneHourAgo = now - 60 * 60 * 1000;
  const oneMinAgo = now - 60 * 1000;

  const timestamps = win.timestamps.filter((t) => t > oneHourAgo);
  const recentMin = timestamps.filter((t) => t > oneMinAgo);

  if (win.cooldownUntil > now) {
    const sec = Math.ceil((win.cooldownUntil - now) / 1000);
    return {
      ok: false,
      retryAfterSec: sec,
      message: `Spotify rate limit active — try again in ${sec}s.`,
    };
  }

  if (now - win.lastCallAt < SPOTIFY_RATE_LIMIT.minSpacingMs) {
    return {
      ok: false,
      retryAfterSec: 1,
      message: 'Please wait a moment between Spotify requests.',
    };
  }

  if (recentMin.length >= SPOTIFY_RATE_LIMIT.perMinute) {
    const oldest = Math.min(...recentMin);
    const sec = Math.max(1, Math.ceil((oldest + 60 * 1000 - now) / 1000));
    return {
      ok: false,
      retryAfterSec: sec,
      message: `Reached ${SPOTIFY_RATE_LIMIT.perMinute} Spotify requests/minute. Retry in ${sec}s.`,
    };
  }

  if (timestamps.length >= SPOTIFY_RATE_LIMIT.perHour) {
    const oldest = Math.min(...timestamps);
    const sec = Math.max(1, Math.ceil((oldest + 60 * 60 * 1000 - now) / 1000));
    return {
      ok: false,
      retryAfterSec: sec,
      message: `Hourly Spotify limit reached (${SPOTIFY_RATE_LIMIT.perHour}/hr). Retry later.`,
    };
  }

  timestamps.push(now);
  saveRateWindow({ timestamps, cooldownUntil: 0, lastCallAt: now }, userId);
  return { ok: true };
}

function applyServerCooldown(seconds: number, userId?: string) {
  const win = loadRateWindow(userId);
  const clamped = Math.max(5, Math.min(3600, Math.ceil(seconds)));
  saveRateWindow(
    {
      ...win,
      cooldownUntil: Date.now() + clamped * 1000,
    },
    userId,
  );
}

// --- PKCE OAuth Flow ---

export async function buildSpotifyAuthorizeUrl(): Promise<string> {
  if (!SPOTIFY_CLIENT_ID) {
    throw new Error('VITE_SPOTIFY_CLIENT_ID is not configured yet.');
  }
  const codeVerifier = randomBase64Url(48);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  const state = randomBase64Url(24);

  sessionStorage.setItem(
    PKCE_KEY,
    JSON.stringify({
      state,
      codeVerifier,
      expiresAt: Date.now() + 10 * 60 * 1000,
    }),
  );

  const params = new URLSearchParams({
    client_id: SPOTIFY_CLIENT_ID,
    response_type: 'code',
    redirect_uri: getSpotifyRedirectUri(),
    code_challenge_method: 'S256',
    code_challenge: codeChallenge,
    state,
    scope: SPOTIFY_SCOPES,
    show_dialog: 'false',
  });

  return `${SPOTIFY_AUTHORIZE_URL}?${params.toString()}`;
}

export async function exchangeSpotifyCode(
  code: string,
  incomingState: string | null,
): Promise<SpotifySession> {
  const raw = sessionStorage.getItem(PKCE_KEY);
  sessionStorage.removeItem(PKCE_KEY); // Single-use
  if (!raw) throw new Error('Spotify login session expired. Please try again.');

  const stored = JSON.parse(raw) as { state?: string; codeVerifier?: string; expiresAt?: number };
  if (
    !stored.state ||
    !stored.codeVerifier ||
    !stored.expiresAt ||
    stored.expiresAt <= Date.now() ||
    !incomingState ||
    stored.state !== incomingState
  ) {
    throw new Error('Invalid OAuth state. Please try connecting again.');
  }

  const res = await fetch(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: SPOTIFY_CLIENT_ID,
      grant_type: 'authorization_code',
      code,
      redirect_uri: getSpotifyRedirectUri(),
      code_verifier: stored.codeVerifier,
    }),
  });

  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || 'Could not complete Spotify sign-in.');
  }

  const session: SpotifySession = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + Math.max(60, (data.expires_in ?? 3600) - 60) * 1000,
  };
  saveSpotifySession(session);

  // Best-effort profile lookup so rate limits are tracked per Spotify user ID
  try {
    const profile = await fetchSpotifyProfile(session.accessToken);
    if (profile) {
      session.user = profile;
      saveSpotifySession(session);
    }
  } catch {
    // Non-fatal; session still usable
  }

  return session;
}

async function refreshSpotifySession(session: SpotifySession): Promise<SpotifySession | null> {
  if (!session.refreshToken || !SPOTIFY_CLIENT_ID) return null;
  const res = await fetch(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: SPOTIFY_CLIENT_ID,
      grant_type: 'refresh_token',
      refresh_token: session.refreshToken,
    }),
  });
  if (!res.ok) {
    saveSpotifySession(null);
    return null;
  }
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!data.access_token) return null;
  const next: SpotifySession = {
    ...session,
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? session.refreshToken,
    expiresAt: Date.now() + Math.max(60, (data.expires_in ?? 3600) - 60) * 1000,
  };
  saveSpotifySession(next);
  return next;
}

async function getValidAccessToken(): Promise<{ token: string; userId?: string } | null> {
  const session = loadSpotifySession();
  if (!session) return null;
  if (session.expiresAt > Date.now() + 10_000) {
    return { token: session.accessToken, userId: session.user?.id };
  }
  const refreshed = await refreshSpotifySession(session);
  if (!refreshed) return null;
  return { token: refreshed.accessToken, userId: refreshed.user?.id };
}

async function fetchSpotifyProfile(accessToken: string): Promise<SpotifyUserProfile | null> {
  const res = await fetch(`${SPOTIFY_API_BASE}/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    id?: string;
    display_name?: string;
    product?: string;
  };
  if (!data.id) return null;
  return {
    id: data.id,
    displayName: data.display_name || 'Spotify User',
    product: data.product,
  };
}

// --- Link Parser (works with zero API key!) ---

export function extractSpotifyEntity(
  input: string,
): { type: 'track' | 'album' | 'playlist'; id: string } | null {
  const trimmed = input.trim();
  const uriMatch = trimmed.match(/^spotify:(track|album|playlist):([A-Za-z0-9]{16,32})$/i);
  if (uriMatch) {
    return {
      type: uriMatch[1].toLowerCase() as 'track' | 'album' | 'playlist',
      id: uriMatch[2],
    };
  }
  const urlMatch = trimmed.match(
    /open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(track|album|playlist)\/([A-Za-z0-9]{16,32})/i,
  );
  if (urlMatch) {
    return {
      type: urlMatch[1].toLowerCase() as 'track' | 'album' | 'playlist',
      id: urlMatch[2],
    };
  }
  return null;
}

export function createSpotifyTrackFromEntity(
  entity: { type: 'track' | 'album' | 'playlist'; id: string },
  title?: string,
  artist?: string,
  mood: MoodId = 'calm',
): Track {
  const fallbackTitle =
    entity.type === 'playlist'
      ? 'Spotify Playlist'
      : entity.type === 'album'
        ? 'Spotify Album'
        : 'Spotify Track';
  return {
    id: `sp-${entity.type}-${entity.id}`,
    title: title || fallbackTitle,
    artist: artist || 'Spotify',
    album: 'Spotify',
    duration: 0,
    mood,
    sourceType: 'url',
    spotifyId: entity.id,
    spotifyType: entity.type,
    provider: 'spotify',
    coverColor: MOOD_MAP[mood].surfaceTint.replace('0.14', '1'),
    addedAt: Date.now(),
  };
}

// --- Rate-Limited Spotify Catalog Search ---

interface SpotifyTrackRaw {
  id?: string;
  name?: string;
  duration_ms?: number;
  artists?: Array<{ name?: string }>;
  album?: {
    name?: string;
    images?: Array<{ url?: string }>;
  };
}

export async function searchSpotifyTracks(
  query: string,
  limit = 16,
  signal?: AbortSignal,
): Promise<Track[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const cacheKey = `${trimmed.toLowerCase()}|${limit}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.tracks;
  }

  const auth = await getValidAccessToken();
  if (!auth) {
    throw new Error('Connect your Spotify account to search Spotify tracks.');
  }

  const slot = consumeRateSlot(auth.userId);
  if (!slot.ok) {
    throw new Error(slot.message);
  }

  const params = new URLSearchParams({
    q: trimmed,
    type: 'track',
    limit: String(Math.min(20, Math.max(1, limit))),
  });

  const res = await fetch(`${SPOTIFY_API_BASE}/search?${params.toString()}`, {
    headers: { Authorization: `Bearer ${auth.token}` },
    signal,
  });

  if (res.status === 429) {
    const retryHeader = Number(res.headers.get('Retry-After') || '30');
    const sec = Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : 30;
    applyServerCooldown(sec, auth.userId);
    throw new Error(`Spotify rate limit reached. Try again in ${Math.ceil(sec)}s.`);
  }

  if (res.status === 401) {
    disconnectSpotify();
    throw new Error('Spotify session expired. Please reconnect.');
  }

  if (!res.ok) {
    throw new Error(`Spotify search failed (${res.status}).`);
  }

  const json = (await res.json()) as { tracks?: { items?: SpotifyTrackRaw[] } };
  const items = Array.isArray(json.tracks?.items) ? json.tracks!.items : [];
  const now = Date.now();

  const tracks: Track[] = items
    .filter((t) => Boolean(t.id && t.name))
    .map((t, idx) => ({
      id: `sp-track-${t.id}`,
      title: String(t.name).slice(0, 120),
      artist:
        (t.artists ?? [])
          .map((a) => a.name)
          .filter(Boolean)
          .join(', ')
          .slice(0, 120) || 'Spotify Artist',
      album: String(t.album?.name || 'Spotify').slice(0, 120),
      duration: Math.max(0, Math.round(Number(t.duration_ms || 0) / 1000)),
      mood: 'calm' as MoodId,
      sourceType: 'url' as const,
      spotifyId: t.id!,
      spotifyType: 'track' as const,
      artworkUrl: t.album?.images?.[0]?.url || t.album?.images?.[1]?.url || undefined,
      provider: 'spotify' as const,
      coverColor: MOOD_MAP.calm.surfaceTint.replace('0.14', '1'),
      addedAt: now + idx,
    }));

  searchCache.set(cacheKey, {
    expiresAt: Date.now() + SPOTIFY_RATE_LIMIT.searchCacheTtlMs,
    tracks,
  });

  return tracks;
}
