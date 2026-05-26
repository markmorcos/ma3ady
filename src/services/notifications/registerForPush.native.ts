// Mobile-side push registration. Idempotently upserts (user_id, token) in
// `push_tokens` so the Edge-Function dispatcher can fan a single appointment
// notification out to every active device for a given user.

import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { supabase } from '@/services/api/supabase';

type PushPlatform = 'ios' | 'android' | 'web';

function platform(): PushPlatform {
  if (Platform.OS === 'ios') return 'ios';
  if (Platform.OS === 'android') return 'android';
  return 'web';
}

// `getExpoPushTokenAsync` reads the EAS projectId from
// `expo.extra.eas.projectId` at build time, but the lookup quietly returns
// null in some build configurations (notably preview profiles with stale
// app.json caches). Passing it explicitly removes the variable.
function resolveProjectId(): string | undefined {
  const fromManifest =
    Constants.expoConfig?.extra?.eas?.projectId ??
    (Constants.easConfig as { projectId?: string } | undefined)?.projectId;
  return typeof fromManifest === 'string' ? fromManifest : undefined;
}

// `PushRegistrationStatus` is persisted under this key in AsyncStorage so a
// dev/settings surface can read the last attempt's outcome — the only way to
// diagnose a release build that has no console attached.
export const PUSH_STATUS_STORAGE_KEY = 'push.lastRegistration';

export type PushRegistrationStatus = {
  at: string;
  ok: boolean;
  token?: string;
  stage?:
    | 'not_device'
    | 'no_session'
    | 'no_permission'
    | 'token_fetch_failed'
    | 'upsert_failed'
    | 'success';
  error?: string;
  projectId?: string;
};

async function recordStatus(status: PushRegistrationStatus): Promise<void> {
  try {
    await AsyncStorage.setItem(PUSH_STATUS_STORAGE_KEY, JSON.stringify(status));
  } catch {
    // AsyncStorage failures are not actionable from here.
  }
  // Unconditional console output — release builds don't run __DEV__ blocks
  // but Android logcat / Xcode Console still capture console.* output, which
  // is the most reliable way to see what's happening on a real device.
  console.log('[registerForPush]', status.stage, status);
}

/**
 * Asks the OS for notification permission, fetches the Expo push token, and
 * upserts it against the signed-in user. Safe to call multiple times — the
 * `(user_id, token)` unique constraint absorbs duplicates.
 *
 * Returns the token on success, or null if the device can't deliver pushes
 * (simulator, missing permission, signed-out, etc.). Never throws.
 */
export async function registerForPush(): Promise<string | null> {
  const projectId = resolveProjectId();
  try {
    if (!Device.isDevice) {
      await recordStatus({
        at: new Date().toISOString(),
        ok: false,
        stage: 'not_device',
        projectId,
      });
      return null;
    }

    const { data: userData } = await supabase.auth.getUser();
    const userId = userData.user?.id;
    if (!userId) {
      await recordStatus({
        at: new Date().toISOString(),
        ok: false,
        stage: 'no_session',
        projectId,
      });
      return null;
    }

    const existing = await Notifications.getPermissionsAsync();
    let granted = existing.granted;
    if (!granted && existing.canAskAgain) {
      const next = await Notifications.requestPermissionsAsync();
      granted = next.granted;
    }
    if (!granted) {
      await recordStatus({
        at: new Date().toISOString(),
        ok: false,
        stage: 'no_permission',
        projectId,
      });
      return null;
    }

    let tokenResult: Awaited<ReturnType<typeof Notifications.getExpoPushTokenAsync>>;
    try {
      tokenResult = await Notifications.getExpoPushTokenAsync(
        projectId ? { projectId } : undefined,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await recordStatus({
        at: new Date().toISOString(),
        ok: false,
        stage: 'token_fetch_failed',
        error: msg,
        projectId,
      });
      return null;
    }
    const token = tokenResult.data;
    if (!token) {
      await recordStatus({
        at: new Date().toISOString(),
        ok: false,
        stage: 'token_fetch_failed',
        error: 'empty_token',
        projectId,
      });
      return null;
    }

    const { error } = await supabase
      .from('push_tokens')
      .upsert(
        {
          user_id: userId,
          token,
          platform: platform(),
          active: true,
          last_seen_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,token' },
      );
    if (error) {
      await recordStatus({
        at: new Date().toISOString(),
        ok: false,
        stage: 'upsert_failed',
        error: error.message,
        token,
        projectId,
      });
      return null;
    }
    await recordStatus({
      at: new Date().toISOString(),
      ok: true,
      stage: 'success',
      token,
      projectId,
    });
    return token;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await recordStatus({
      at: new Date().toISOString(),
      ok: false,
      stage: 'token_fetch_failed',
      error: msg,
      projectId,
    });
    return null;
  }
}

/**
 * Marks the current device's Expo push token inactive so the backend
 * dispatcher stops sending to a logged-out device. Called from
 * `authStore.signOut`. We don't delete the row — keeping it around lets us
 * track multi-device patterns + reactivate cheaply on next sign-in.
 *
 * Resolves the current device token via `Notifications.getExpoPushTokenAsync`
 * rather than requiring callers to remember the value across the auth
 * boundary. Idempotent and never throws.
 */
export async function deactivatePushToken(): Promise<void> {
  try {
    if (!Device.isDevice) return;
    const existing = await Notifications.getPermissionsAsync();
    if (!existing.granted) return;
    const tokenResult = await Notifications.getExpoPushTokenAsync();
    const token = tokenResult.data;
    if (!token) return;
    await supabase
      .from('push_tokens')
      .update({ active: false })
      .eq('token', token);
  } catch (err) {
    if (__DEV__) console.warn('[deactivatePushToken] failed', err);
  }
}
