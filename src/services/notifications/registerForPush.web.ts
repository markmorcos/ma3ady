// Web stub for the mobile push-token registration. No-ops on the web
// platform; real Web Push (Service Worker + Web Push API) ships in a
// separate change. The signatures match the native impl so the shared
// callers can invoke without a Platform.OS branch.

export async function registerForPush(): Promise<string | null> {
  if (__DEV__) {
    console.warn(
      '[push] Web Push not implemented yet — notifications will only fire on iOS/Android. See TODO in registerForPush.web.ts.',
    );
  }
  return null;
}

export async function deactivatePushToken(): Promise<void> {
  // no-op — no token registered on web
}
