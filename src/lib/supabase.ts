import { createClient, User as SupabaseUser } from '@supabase/supabase-js';
import supabaseConfig from '../../supabase-config.json';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || supabaseConfig.url;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || supabaseConfig.anonKey;

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

export interface AppUser {
  uid: string;
  displayName: string;
  email?: string | null;
  isAnonymous: boolean;
}

export function mapSupabaseUser(user: SupabaseUser | null): AppUser | null {
  if (!user) return null;
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const name =
    (typeof meta.display_name === 'string' && meta.display_name.trim()) ||
    (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
    (typeof meta.name === 'string' && meta.name.trim()) ||
    (user.email ? user.email.split('@')[0] : '') ||
    'Listener';

  return {
    uid: user.id,
    displayName: name.slice(0, 50),
    email: user.email ?? null,
    isAnonymous: Boolean(user.is_anonymous),
  };
}

export function subscribeToAuth(callback: (user: AppUser | null) => void): () => void {
  supabase.auth
    .getSession()
    .then(({ data }) => callback(mapSupabaseUser(data.session?.user ?? null)))
    .catch(() => callback(null));

  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    callback(mapSupabaseUser(session?.user ?? null));
  });

  return () => data.subscription.unsubscribe();
}

export async function getCurrentUser(): Promise<AppUser | null> {
  const { data } = await supabase.auth.getUser();
  return mapSupabaseUser(data.user ?? null);
}

/**
 * Instant guest sign-in via Supabase Anonymous Auth.
 * Requires "Allow anonymous sign-ins" enabled in Supabase Auth -> Providers.
 */
export async function signInAsGuest(displayName: string): Promise<AppUser> {
  const cleanName = displayName.trim().slice(0, 40) || 'Listener';
  const { data, error } = await supabase.auth.signInAnonymously({
    options: {
      data: { display_name: cleanName },
    },
  });
  if (error) throw error;
  const mapped = mapSupabaseUser(data.user);
  if (!mapped) throw new Error('Could not create listener session.');
  return mapped;
}

/**
 * Optional Google OAuth sign-in (works once Google provider is enabled in Supabase).
 */
export async function signInWithGoogle(): Promise<void> {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${window.location.origin}/app`,
    },
  });
  if (error) throw error;
}

export async function signOutUser(): Promise<void> {
  await supabase.auth.signOut();
}

export function isQuotaError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return msg.includes('quota') || msg.includes('rate limit') || msg.includes('429');
}

export function isSchemaMissingError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return msg.includes('relation') && msg.includes('does not exist') || msg.includes('pgrst205');
}
