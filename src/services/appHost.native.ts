// Native build can't ask the OS for "where would this app be served on
// the web?" — that's a build-time decision. EAS profiles inject the
// correct host via EXPO_PUBLIC_APP_HOST (preview-app.ma3ady.com for
// preview, app.ma3ady.com for production).

const FALLBACK = 'app.ma3ady.com';

// Marketing lives on the apex (ma3ady.com, preview.ma3ady.com); the SPA
// lives on its `app.` subdomain. If a build accidentally bakes the apex
// into EXPO_PUBLIC_APP_HOST, share links would 404 against the marketing
// site. Normalize defensively so a misconfigured env var never produces
// a broken share URL.
function normalize(host: string): string {
  if (host === 'ma3ady.com') return 'app.ma3ady.com';
  if (host === 'preview.ma3ady.com') return 'preview-app.ma3ady.com';
  return host;
}

export function appHost(): string {
  const raw = process.env.EXPO_PUBLIC_APP_HOST?.trim();
  const host = normalize(raw || FALLBACK);
  return `https://${host}`;
}
