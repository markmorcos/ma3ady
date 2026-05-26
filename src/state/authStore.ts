import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import { create } from 'zustand';
import { supabase } from '@/services/api/supabase';
import { signInWithGoogle as runGoogleSignIn } from '@/services/auth/googleSignIn';
import { useTenantStore } from '@/state/tenantStore';
import { type Profile } from '@/types/db';

const STORAGE_KEY_TENANT_ID = 'app.tenantId';

type AuthState = {
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  setSession: (session: Session | null) => void;
  setProfile: (profile: Profile | null) => void;
  refresh: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
};

async function loadProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  if (error) {
    console.error('[authStore] failed to load profile', error);
    return null;
  }
  return data;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  session: null,
  profile: null,
  loading: true,
  setSession: (session) => set({ session, loading: false }),
  setProfile: (profile) => set({ profile }),

  // Restore session + profile from the supabase client. Pure session
  // restoration; explicitly does NOT call claim-bookings — that fires
  // only on actual sign-in moments via the auth callback, not on every
  // app boot or token refresh that happens to call refresh().
  refresh: async () => {
    const { data } = await supabase.auth.getSession();
    const session = data.session;
    if (!session) {
      set({ session: null, profile: null, loading: false });
      return;
    }

    const profile = await loadProfile(session.user.id);
    set({ session, profile, loading: false });
  },

  signInWithGoogle: async () => {
    set({ loading: true });
    try {
      await runGoogleSignIn();
      await get().refresh();
      // Hydrate memberships so routeAfterSignIn can compute the correct
      // home (/admin vs /) from the user's role on this device. Without
      // this the native happy-path resolves before /auth/callback runs
      // its own refresh and an owner lands on / instead of /admin.
      // Swallow errors — brand-new accounts have no memberships and the
      // screens render that empty state gracefully.
      try {
        await useTenantStore.getState().refresh();
      } catch (err) {
        if (__DEV__) console.warn('[authStore] tenant refresh failed', err);
      }
    } finally {
      set({ loading: false });
    }
  },

  signOut: async () => {
    // Best-effort: tear down the device's push token before clearing the
    // session so the backend dispatcher stops fanning notifications to a
    // signed-out device. Must run before supabase.auth.signOut() because
    // the update relies on the user's JWT for RLS. Failure must not block
    // sign-out.
    try {
      const { deactivatePushToken } = await import(
        '@/services/notifications/registerForPush'
      );
      await deactivatePushToken();
    } catch (err) {
      if (__DEV__) console.warn('[authStore] deactivate push token failed', err);
    }
    await supabase.auth.signOut();
    await AsyncStorage.removeItem(STORAGE_KEY_TENANT_ID);
    useTenantStore.getState().reset();
    set({ session: null, profile: null });
  },
}));

supabase.auth.onAuthStateChange((event, session) => {
  useAuthStore.getState().setSession(session);

  // Re-register the device's Expo push token whenever a session
  // materialises post-boot. The boot sequence only registers when a
  // session is already restored at startup, so a cold-boot-signed-out →
  // sign-in flow would otherwise never write a push_tokens row. The
  // upsert is idempotent on (user_id, token), so firing on every
  // signed-in transition (INITIAL_SESSION when present, SIGNED_IN,
  // TOKEN_REFRESHED) is safe and just refreshes last_seen_at.
  if (
    session &&
    (event === 'SIGNED_IN' ||
      event === 'INITIAL_SESSION' ||
      event === 'TOKEN_REFRESHED')
  ) {
    void import('@/services/notifications/registerForPush').then((m) =>
      m.registerForPush(),
    );
  }
});
