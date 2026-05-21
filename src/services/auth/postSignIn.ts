import { Href, router } from 'expo-router';
import { homeRouteForRole, useTenantStore } from '@/state/tenantStore';

/**
 * Returns a safe internal path or undefined. Rejects anything that could
 * navigate to an external origin (https://, protocol-relative //, scheme:).
 */
export function sanitizeReturnTo(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length === 0) return undefined;
  if (!raw.startsWith('/')) return undefined;
  // Block protocol-relative URLs and Windows-style backslash tricks.
  if (raw.startsWith('//')) return undefined;
  if (raw.startsWith('/\\')) return undefined;
  return raw;
}

/**
 * Reads the active role straight from the tenant store. We can't use
 * `useCurrentRole()` here because this runs outside React render, but
 * the store snapshot is up-to-date by the time we land here (callback
 * awaits `useTenantStore.refresh()` before calling routeAfterSignIn).
 */
function currentRoleFromStore() {
  const { tenants, currentTenantId } = useTenantStore.getState();
  if (!currentTenantId) return null;
  return tenants.find((t) => t.id === currentTenantId)?.role ?? null;
}

/**
 * Routes the user after sign-in finishes.
 *
 * Policy:
 *   - If the caller passed an explicit `return_to`, replace the current
 *     (sign-in) screen with that path. This covers layout-redirect entries
 *     like `<Redirect href={{ pathname: '/sign-in', params: { return_to } }}/>`.
 *   - Otherwise, route to the role-appropriate home (`/admin` for staff,
 *     `/` for everyone else). Without this, an owner/admin signing in from
 *     the landing page lands on the customer home even though their role
 *     belongs on the admin dashboard.
 */
export function routeAfterSignIn(returnTo: unknown): void {
  const sanitized = sanitizeReturnTo(returnTo);
  if (sanitized) {
    router.replace(sanitized as Href);
    return;
  }
  const home = homeRouteForRole(currentRoleFromStore());
  router.replace(home as Href);
}
