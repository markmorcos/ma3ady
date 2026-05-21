import { Redirect, Stack, usePathname } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { RouteErrorBoundary } from '@/components/RouteErrorBoundary';
import { useTheme } from '@/design/ThemeProvider';
import { useBootGate } from '@/hooks/useBootGate';
import { useAuthStore } from '@/state/authStore';
import { isStaffRole, useCurrentRole, useTenantStore } from '@/state/tenantStore';

export default function AdminLayout() {
  const theme = useTheme();
  const ready = useBootGate();
  const session = useAuthStore((s) => s.session);
  const role = useCurrentRole();
  const tenants = useTenantStore((s) => s.tenants);
  const currentTenantId = useTenantStore((s) => s.currentTenantId);
  const pathname = usePathname();

  // Defer ALL redirect decisions until the boot sequence has settled
  // and any in-flight tenant fetch (e.g. immediately after sign-in)
  // has resolved. Otherwise a hard refresh on /admin bounces the user
  // to /sign-in because session reads null before the auth phase
  // restores it.
  if (!ready) {
    return (
      <View style={[styles.gate, { backgroundColor: theme.colors.bg }]}>
        <ActivityIndicator color={theme.colors.brand[500]} />
      </View>
    );
  }

  if (!session) {
    return (
      <Redirect href={{ pathname: '/sign-in', params: { return_to: pathname } }} />
    );
  }
  // Signed-in user with no memberships at all has no admin to show — send
  // them to the onboarding claim-slug flow so they can create one, instead
  // of dumping them on /admin with "No tenant selected".
  if (tenants.length === 0) {
    return <Redirect href="/(onboarding)/welcome" />;
  }
  // Multi-tenant user with no current selection (shouldn't happen because
  // `deriveCurrent` auto-picks, but defensive): bounce to the picker so
  // they can choose explicitly rather than rendering an empty dashboard.
  if (!currentTenantId) {
    return <Redirect href="/(app)/tenants/picker" />;
  }
  if (role && !isStaffRole(role)) {
    return <Redirect href="/" />;
  }

  return (
    <RouteErrorBoundary>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.bg },
        }}
      />
    </RouteErrorBoundary>
  );
}

const styles = StyleSheet.create({
  gate: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
