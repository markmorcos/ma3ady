// Web build derives the share-link host from the browser's own origin.
// On preview-app.ma3ady.com that returns https://preview-app.ma3ady.com;
// on app.ma3ady.com it returns https://app.ma3ady.com. Local `expo start
// --web` returns http://localhost:8081 — share links during dev point
// back at the dev server, which is the expected behavior.
//
// If the SPA ever ends up served from the marketing apex (`ma3ady.com` or
// `preview.ma3ady.com`) — e.g. via a DNS misroute or a manual paste — the
// normalize() shim rewrites the share host back to the `app.` subdomain
// so tenant links don't 404 against the marketing site.

function normalizeOrigin(origin: string): string {
  try {
    const url = new URL(origin);
    if (url.host === 'ma3ady.com') url.host = 'app.ma3ady.com';
    else if (url.host === 'preview.ma3ady.com') url.host = 'preview-app.ma3ady.com';
    return url.origin;
  } catch {
    return origin;
  }
}

export function appHost(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return normalizeOrigin(window.location.origin);
  }
  // SSR / SSG safety guard; never reached in the SPA at runtime.
  return 'https://app.ma3ady.com';
}
