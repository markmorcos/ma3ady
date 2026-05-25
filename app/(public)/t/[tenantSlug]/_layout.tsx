import { useQuery } from '@tanstack/react-query';
import { Stack, useGlobalSearchParams, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { EmptyState } from '@/components/EmptyState';
import { TenantHeader } from '@/components/TenantHeader';
import { useTheme } from '@/design/ThemeProvider';
import { getTenantBySlug } from '@/services/api/tenants';

export default function TenantLayout() {
  const { t } = useTranslation();
  const theme = useTheme();
  // useLocalSearchParams can be unpopulated when a layout renders on a cold
  // web load (the layout mounts a tick before the dynamic segment binds),
  // which would briefly render the "tenant not found" empty state on
  // app.ma3ady.com/t/<slug>. useGlobalSearchParams reads from the URL bar,
  // so it has the value on first paint; fall through to useLocalSearchParams
  // for native, where the local-scope value is the canonical one.
  const local = useLocalSearchParams<{ tenantSlug?: string }>();
  const global = useGlobalSearchParams<{ tenantSlug?: string }>();
  const tenantSlug = (local.tenantSlug ?? global.tenantSlug ?? '').trim();

  const { data: tenant, isLoading } = useQuery({
    queryKey: ['tenant', tenantSlug],
    queryFn: () => getTenantBySlug(tenantSlug),
    enabled: !!tenantSlug,
  });

  // While the slug is still resolving from the URL (web cold load) or the
  // tenant query is in flight, show the spinner — not the "not found" empty
  // state, which would briefly render at /t/<slug> before the param binds.
  if (!tenantSlug || isLoading) {
    return (
      <View style={[styles.center, { backgroundColor: theme.colors.bg }]}>
        <ActivityIndicator color={theme.colors.brand[500]} />
      </View>
    );
  }

  if (!tenant) {
    return (
      <View style={[styles.center, { backgroundColor: theme.colors.bg }]}>
        <EmptyState
          icon="alert-triangle"
          title={t('booking.tenantNotFound')}
          body={t('booking.tenantNotFoundBody')}
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.bg }]}>
      {/* The layout owns the tenant header so it persists across the
          nested routes (/, /[serviceId]/slots, /book, /confirmation).
          Nested screens MUST NOT render another TenantHeader. */}
      <TenantHeader tenant={tenant} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.bg },
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
});
