import { useQuery } from '@tanstack/react-query';
import { fromZonedTime } from 'date-fns-tz';
import { router, Stack } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { DateTimeField } from '@/components/DateTimeField';
import { EmptyState } from '@/components/EmptyState';
import { Icon } from '@/components/Icon';
import { Input } from '@/components/Input';
import { Text } from '@/components/Text';
import { useTheme } from '@/design/ThemeProvider';
import { useThemedHeaderOptions } from '@/hooks/useThemedHeader';
import { getAvailableSlots } from '@/services/api/availability';
import {
  bookAppointmentAsStaff,
  ForbiddenError,
  searchGuestContacts,
  SlotTakenError,
  type GuestContactSuggestion,
} from '@/services/api/booking';
import { getAllServices } from '@/services/api/services';
import { useTenantStore } from '@/state/tenantStore';
import { useToastStore } from '@/state/toastStore';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function nowLocalInput(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() + (30 - (d.getMinutes() % 30)), 0, 0);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function NewAppointmentScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const tenant = useTenantStore((s) =>
    s.tenants.find((tt) => tt.id === s.currentTenantId),
  );
  const showToast = useToastStore((s) => s.show);
  const headerOptions = useThemedHeaderOptions(t('admin.newAppointment.title'));

  const tenantId = tenant?.id ?? '';
  const tenantSlug = tenant?.slug ?? '';
  const tenantTz = tenant?.timezone ?? 'UTC';

  const [serviceId, setServiceId] = useState<string | null>(null);
  const [whenLocal, setWhenLocal] = useState<string>(nowLocalInput());
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [emailDebounced, setEmailDebounced] = useState('');
  const [autocompleteOpen, setAutocompleteOpen] = useState(true);

  const services = useQuery({
    queryKey: ['admin-services', tenantId],
    queryFn: () => getAllServices(tenantId),
    enabled: !!tenantId,
  });
  const activeServices = useMemo(
    () => (services.data ?? []).filter((s) => s.active),
    [services.data],
  );

  // Default to the first active service once they load.
  useEffect(() => {
    if (!serviceId && activeServices.length > 0) {
      setServiceId(activeServices[0]!.id);
    }
  }, [activeServices, serviceId]);

  // Debounce email input for the autocomplete query.
  useEffect(() => {
    const handle = setTimeout(() => setEmailDebounced(email.trim()), 250);
    return () => clearTimeout(handle);
  }, [email]);

  const suggestions = useQuery({
    queryKey: ['guest-contacts-search', tenantId, emailDebounced],
    queryFn: () => searchGuestContacts(tenantId, emailDebounced),
    enabled: !!tenantId && emailDebounced.length >= 2 && autocompleteOpen,
  });

  // Outside-hours advisory: compare the chosen start against the same day's
  // available slots. If none match, surface the warning (advisory only).
  const startsAtUtc = useMemo(() => {
    try {
      return fromZonedTime(whenLocal, tenantTz);
    } catch {
      return null;
    }
  }, [whenLocal, tenantTz]);

  const slotsForDay = useQuery({
    queryKey: ['admin-day-slots', tenantSlug, serviceId, whenLocal.slice(0, 10)],
    queryFn: async () => {
      if (!tenantSlug || !serviceId || !startsAtUtc) return [];
      const day = whenLocal.slice(0, 10);
      const from = fromZonedTime(`${day}T00:00`, tenantTz);
      const to = new Date(from);
      to.setUTCDate(to.getUTCDate() + 1);
      return getAvailableSlots({
        tenantSlug,
        serviceId,
        from,
        to,
      });
    },
    enabled: !!tenantSlug && !!serviceId && !!startsAtUtc,
  });

  const outsideHours = useMemo(() => {
    if (!startsAtUtc) return false;
    if (slotsForDay.isLoading || !slotsForDay.data) return false;
    if (slotsForDay.data.length === 0) return true;
    const targetMs = startsAtUtc.getTime();
    return !slotsForDay.data.some((s) => {
      const a = new Date(s.starts_at).getTime();
      const b = new Date(s.ends_at).getTime();
      return targetMs >= a && targetMs < b;
    });
  }, [startsAtUtc, slotsForDay.data, slotsForDay.isLoading]);

  const emailValid = EMAIL_RE.test(email.trim());
  const canSubmit =
    !!serviceId &&
    !!name.trim() &&
    emailValid &&
    !!startsAtUtc &&
    !!tenantId &&
    !submitting;

  const onSelectSuggestion = (s: GuestContactSuggestion) => {
    setEmail(s.email);
    setName(s.name);
    setPhone(s.phone ?? '');
    setAutocompleteOpen(false);
  };

  const onSubmit = async () => {
    if (!canSubmit || !serviceId || !startsAtUtc) return;
    setSubmitting(true);
    try {
      const result = await bookAppointmentAsStaff({
        tenantId,
        serviceId,
        startsAt: startsAtUtc,
        guestName: name.trim(),
        guestEmail: email.trim(),
        guestPhone: phone.trim() || null,
        guestNotes: notes.trim() || null,
      });
      router.replace({
        pathname: '/admin/appointment/[id]',
        params: { id: result.appointment_id },
      });
    } catch (err) {
      if (err instanceof SlotTakenError) {
        showToast({ kind: 'warning', message: t('admin.newAppointment.slotTakenToast') });
      } else if (err instanceof ForbiddenError) {
        showToast({ kind: 'danger', message: t('admin.newAppointment.forbiddenToast') });
      } else {
        const msg = err instanceof Error ? err.message : 'unknown';
        showToast({ kind: 'danger', message: msg });
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (!tenant) {
    return (
      <>
        <Stack.Screen options={headerOptions} />
        <View style={styles.center}>
          <EmptyState icon="alert-triangle" title={t('admin.noTenantSelected')} />
        </View>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={headerOptions} />
      <ScrollView
        contentContainerStyle={styles.content}
        style={{ backgroundColor: theme.colors.surface }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.section}>
          <Text variant="label" color="muted">
            {t('admin.newAppointment.serviceLabel')}
          </Text>
          {services.isLoading ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : activeServices.length === 0 ? (
            <Text variant="body" color="muted">
              {t('admin.servicesEmpty')}
            </Text>
          ) : (
            <View style={styles.serviceList}>
              {activeServices.map((svc) => {
                const selected = svc.id === serviceId;
                return (
                  <Pressable
                    key={svc.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => setServiceId(svc.id)}
                    style={[
                      styles.serviceRow,
                      {
                        borderColor: selected
                          ? theme.colors.primary
                          : theme.colors.outlineVariant,
                        backgroundColor: selected
                          ? theme.colors.primaryContainer
                          : theme.colors.surface,
                      },
                    ]}
                  >
                    <View style={styles.flex}>
                      <Text variant="bodyStrong">{svc.name}</Text>
                      <Text variant="caption" color="muted">
                        {t('booking.minutes', { count: svc.duration_minutes })}
                      </Text>
                    </View>
                    {selected ? (
                      <Icon name="check" size={18} color="primary" />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        <DateTimeField
          label={t('admin.newAppointment.dateLabel')}
          value={whenLocal}
          onChange={setWhenLocal}
        />

        {outsideHours ? (
          <Card>
            <View style={styles.warnRow}>
              <Icon name="triangle-alert" size={18} color="onSurfaceVariant" />
              <Text variant="bodyMd" style={styles.flex}>
                {t('admin.newAppointment.outsideHoursWarning')}
              </Text>
            </View>
          </Card>
        ) : null}

        <View style={styles.section}>
          <Text variant="label" color="muted">
            {t('admin.newAppointment.contactSection')}
          </Text>
          <Input
            label={t('booking.email')}
            value={email}
            onChangeText={(v) => {
              setEmail(v);
              setAutocompleteOpen(true);
            }}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            error={email && !emailValid ? t('booking.invalidEmail') : undefined}
            leadingIcon={<Icon name="mail" size={18} color="onSurfaceVariant" />}
          />
          {autocompleteOpen && (suggestions.data ?? []).length > 0 ? (
            <View
              style={[
                styles.autocomplete,
                {
                  borderColor: theme.colors.outlineVariant,
                  backgroundColor: theme.colors.surface,
                },
              ]}
            >
              <Text variant="caption" color="muted" style={styles.autocompleteHint}>
                {t('admin.newAppointment.autocompleteHint')}
              </Text>
              {(suggestions.data ?? []).map((s) => (
                <Pressable
                  key={s.id}
                  accessibilityRole="button"
                  onPress={() => onSelectSuggestion(s)}
                  style={styles.suggestion}
                >
                  <Text variant="bodyStrong">{s.name}</Text>
                  <Text variant="caption" color="muted">
                    {s.email}
                    {s.phone ? ` · ${s.phone}` : ''}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <Input
            label={t('booking.name')}
            value={name}
            onChangeText={setName}
            autoCapitalize="words"
            leadingIcon={<Icon name="user" size={18} color="onSurfaceVariant" />}
          />
          <Input
            label={t('booking.phone')}
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            leadingIcon={<Icon name="phone" size={18} color="onSurfaceVariant" />}
          />
          <Input
            label={t('booking.notes')}
            value={notes}
            onChangeText={setNotes}
            multiline
            numberOfLines={3}
            maxLength={500}
            leadingIcon={<Icon name="edit" size={18} color="onSurfaceVariant" />}
          />
        </View>

        <Button
          label={t('admin.newAppointment.submitCta')}
          variant="filled"
          size="lg"
          fullWidth
          leadingIcon={<Icon name="check-check" size={20} color="onPrimary" />}
          loading={submitting}
          disabled={!canSubmit}
          onPress={onSubmit}
        />
        <Text variant="caption" color="muted" style={styles.subtext}>
          {t('admin.newAppointment.submitSubtext')}
        </Text>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 16, paddingBottom: 32 },
  section: { gap: 8 },
  serviceList: { gap: 8 },
  serviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
  },
  flex: { flex: 1 },
  warnRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  autocomplete: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 8,
    gap: 4,
  },
  autocompleteHint: { paddingHorizontal: 6, paddingBottom: 4 },
  suggestion: { paddingVertical: 8, paddingHorizontal: 6, gap: 2 },
  subtext: { textAlign: 'center', marginTop: -8 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
});
