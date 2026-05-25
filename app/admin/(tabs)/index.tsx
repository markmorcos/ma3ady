import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  View,
} from 'react-native';
import { EmptyState } from '@/components/EmptyState';
import { FAB } from '@/components/FAB';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { useTheme } from '@/design/ThemeProvider';
import { AppointmentTimeline } from '@/features/admin/AppointmentTimeline';
import { StatsCard } from '@/features/admin/StatsCard';
import { appHost } from '@/services/appHost';
import {
  getTenantStats,
  getTodayAppointments,
} from '@/services/api/admin';
import { isStaffRole, useCurrentRole, useTenantStore } from '@/state/tenantStore';

export default function AdminTodayScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const tenants = useTenantStore((s) => s.tenants);
  const tenant = useTenantStore((s) =>
    s.tenants.find((tt) => tt.id === s.currentTenantId),
  );
  const role = useCurrentRole();
  const canBook = isStaffRole(role);
  const multiTenant = tenants.length > 1;

  const tenantId = tenant?.id;
  const tenantTz = tenant?.timezone ?? 'UTC';

  const today = useQuery({
    queryKey: ['admin-today', tenantId, tenantTz],
    queryFn: () => getTodayAppointments(tenantId ?? '', tenantTz),
    enabled: !!tenantId,
  });
  const stats = useQuery({
    queryKey: ['admin-stats', tenantId, tenantTz],
    queryFn: () => getTenantStats(tenantId ?? '', tenantTz),
    enabled: !!tenantId,
  });

  const onRefresh = () => {
    void today.refetch();
    void stats.refetch();
  };

  const onShare = async () => {
    if (!tenant) return;
    const url = `${appHost()}/t/${tenant.slug}`;
    try {
      await Share.share({
        message: t('admin.shareLinkMessage', { tenantName: tenant.name, url }),
        url,
      });
    } catch {
      // user cancelled or sheet failed; nothing to do
    }
  };

  if (!tenantId) {
    return (
      <View style={styles.center}>
        <EmptyState icon="alert-triangle" title={t('admin.noTenantSelected')} />
      </View>
    );
  }

  return (
    <View style={[styles.flex, { backgroundColor: theme.colors.surface }]}>
      <ScrollView
        contentContainerStyle={styles.content}
        style={{ backgroundColor: theme.colors.surface }}
        refreshControl={
          <RefreshControl
            refreshing={today.isFetching || stats.isFetching}
            onRefresh={onRefresh}
            tintColor={theme.colors.primary}
          />
        }
      >
      <View style={styles.headerRow}>
        <View style={styles.flex}>
          {multiTenant ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/(app)/tenants/picker')}
              style={styles.tenantNameRow}
            >
              <Text variant="headlineSm" style={{ color: theme.colors.onSurface }}>
                {tenant?.name}
              </Text>
              <Icon name="chevron-right" size={20} color="onSurfaceVariant" />
            </Pressable>
          ) : (
            <Text variant="headlineSm" style={{ color: theme.colors.onSurface }}>
              {tenant?.name}
            </Text>
          )}
          <Text variant="bodyMd" style={{ color: theme.colors.onSurfaceVariant }}>
            {t('admin.todaySubtitle')}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('admin.shareLink')}
          onPress={onShare}
          hitSlop={8}
          style={[
            styles.shareButton,
            { borderColor: theme.colors.primary, borderRadius: theme.shape.full },
          ]}
        >
          <Icon name="link" size={18} color="primary" />
          <Text variant="labelLg" color="primary">
            {t('admin.shareLink')}
          </Text>
        </Pressable>
      </View>

      <View style={styles.statsRow}>
        <StatsCard
          tone="primary"
          icon="calendar"
          label={t('admin.statTodayCount')}
          value={String(stats.data?.todayCount ?? 0)}
        />
        <StatsCard
          tone="tertiary"
          icon="calendar-clock"
          label={t('admin.statWeekConfirmed')}
          value={String(stats.data?.weekConfirmed ?? 0)}
        />
        <StatsCard
          tone="secondary"
          icon="triangle-alert"
          label={t('admin.statNoShowRate')}
          value={`${Math.round((stats.data?.noShowRate ?? 0) * 100)}%`}
        />
      </View>

      <Text
        variant="titleSm"
        style={{
          color: theme.colors.onSurfaceVariant,
          textTransform: 'uppercase',
          letterSpacing: 0.5,
          marginTop: 12,
        }}
      >
        {t('admin.todayScheduleEyebrow')}
      </Text>

      {today.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : (today.data ?? []).length === 0 ? (
        <EmptyState icon="calendar" title={t('admin.todayEmpty')} />
      ) : (
        <AppointmentTimeline
          appointments={today.data ?? []}
          tenantTimezone={tenantTz}
        />
      )}
      </ScrollView>
      {canBook ? (
        <FAB
          label={t('admin.newAppointment.fab')}
          icon={<Icon name="plus" size={20} color="onPrimaryContainer" />}
          onPress={() => router.push('/admin/appointment/new')}
          style={styles.fab}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  flex: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  tenantNameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  shareButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  statsRow: { flexDirection: 'row', gap: 10, marginTop: 8 },
  list: { gap: 8, marginTop: 8 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  fab: { position: 'absolute', end: 16, bottom: 16 },
});
