import AsyncStorage from '@react-native-async-storage/async-storage';
import { Stack } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors } from '@/design/colors';
import { useTheme } from '@/design/ThemeProvider';
import {
  PUSH_STATUS_STORAGE_KEY,
  type PushRegistrationStatus,
  registerForPush,
} from '@/services/notifications/registerForPush';

export default function DevPush() {
  const theme = useTheme();
  const [status, setStatus] = useState<PushRegistrationStatus | null>(null);
  const [rerunning, setRerunning] = useState(false);

  const refresh = useCallback(async () => {
    const raw = await AsyncStorage.getItem(PUSH_STATUS_STORAGE_KEY);
    setStatus(raw ? (JSON.parse(raw) as PushRegistrationStatus) : null);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const rerun = async () => {
    setRerunning(true);
    try {
      await registerForPush();
      await refresh();
    } finally {
      setRerunning(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: '/dev/push' }} />
      <ScrollView contentContainerStyle={styles.container}>
        {status ? (
          <>
            <Row label="Stage" value={status.stage ?? '(none)'} />
            <Row label="OK" value={String(status.ok)} />
            <Row label="When" value={status.at} />
            {status.token ? (
              <Row label="Token" value={truncateToken(status.token)} />
            ) : null}
            {status.projectId ? <Row label="projectId" value={status.projectId} /> : null}
            {status.error ? (
              <Row label="Error" value={status.error} highlightColor={theme.colors.danger} />
            ) : null}
          </>
        ) : (
          <Text style={styles.empty}>
            No registration attempt recorded yet. Either the app hasn&apos;t
            signed in since installation, or the registration code hasn&apos;t
            run. Tap &quot;Re-run registration&quot; below.
          </Text>
        )}

        <View style={styles.buttons}>
          <Pressable
            onPress={() => void refresh()}
            accessibilityRole="button"
            style={styles.button}
          >
            <Text style={styles.buttonText}>Refresh</Text>
          </Pressable>
          <Pressable
            onPress={() => void rerun()}
            accessibilityRole="button"
            disabled={rerunning}
            style={[styles.button, styles.buttonPrimary, rerunning && styles.buttonDisabled]}
          >
            <Text style={[styles.buttonText, styles.buttonTextPrimary]}>
              {rerunning ? 'Running…' : 'Re-run registration'}
            </Text>
          </Pressable>
        </View>

        <Text style={styles.legend}>
          Stages: not_device · no_session · no_permission · token_fetch_failed
          · upsert_failed · success
        </Text>
      </ScrollView>
    </>
  );
}

function Row({
  label,
  value,
  highlightColor,
}: {
  label: string;
  value: string;
  highlightColor?: string;
}) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text
        style={[styles.rowValue, highlightColor ? { color: highlightColor } : null]}
        selectable
      >
        {value}
      </Text>
    </View>
  );
}

function truncateToken(token: string): string {
  if (token.length <= 40) return token;
  return `${token.slice(0, 28)}…${token.slice(-8)}`;
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 12 },
  empty: { fontSize: 14, opacity: 0.7 },
  row: { gap: 2 },
  rowLabel: { fontSize: 12, opacity: 0.6, textTransform: 'uppercase' },
  rowValue: { fontSize: 14, fontFamily: 'monospace' },
  buttons: { flexDirection: 'row', gap: 12, marginTop: 16 },
  button: {
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  buttonPrimary: { backgroundColor: colors.brand500, borderColor: colors.brand500 },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { fontSize: 14 },
  buttonTextPrimary: { color: colors.white, fontWeight: '600' },
  legend: { fontSize: 12, opacity: 0.6, marginTop: 16 },
});
