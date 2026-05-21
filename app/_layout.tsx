import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { runBootSequence } from '@/boot/bootSequence';
import { defaultRunners } from '@/boot/defaultRunners';
import { MisconfiguredScreen } from '@/components/MisconfiguredScreen';
import { RootErrorBoundary } from '@/components/RootErrorBoundary';
import { ToastViewport } from '@/components/Toast';
import { ThemeProvider, useTheme } from '@/design/ThemeProvider';
import { useNotificationDeepLink } from '@/services/notifications/notificationHandler';
import { setupGlobalHandlers } from '@/services/observability/setupGlobalHandlers';
import { useAppStore } from '@/state/appStore';
// Web-only: paints html/body + overrides react-navigation's default
// screen-wrapper bg so the centered max-width Stack screens don't
// leak light bars on either side. Metro's web bundler resolves the
// `.css` import directly; native bundles ignore it.
import '@/styles/global.css';

setupGlobalHandlers();

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

function NotificationDeepLinks({ children }: { children: ReactNode }) {
  // Routes notification taps to the right screen. Native-only side effect;
  // the web stub is a no-op until Web Push lands. Lives in a child component
  // (not in `RootLayout` body) so the hook runs inside the navigation tree
  // and `router` is wired.
  useNotificationDeepLink();
  return <>{children}</>;
}

function ThemedSafeArea({ children }: { children: ReactNode }) {
  const theme = useTheme();
  // Background canvas is painted by app/+html.tsx — CSS in the document
  // head with prefers-color-scheme rules covers both react-navigation's
  // default screen wrapper bg (the rgb(242, 242, 242) leak on either
  // side of the max-width-centered columns) and the html element itself
  // before React mounts.
  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={[styles.safe, { backgroundColor: theme.colors.bg }]}
    >
      {children}
    </SafeAreaView>
  );
}

function ThemedStack() {
  const theme = useTheme();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: theme.colors.bg },
      }}
    />
  );
}

export default function RootLayout() {
  const bootPhase = useAppStore((s) => s.bootPhase);
  const bootError = useAppStore((s) => s.bootError);
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            gcTime: 5 * 60_000,
            retry: 1,
          },
        },
      }),
  );

  useEffect(() => {
    void runBootSequence(defaultRunners);
  }, []);

  useEffect(() => {
    if (
      bootPhase === 'ready' ||
      bootPhase === 'degraded' ||
      bootPhase === 'misconfigured'
    ) {
      void SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [bootPhase]);

  if (bootPhase === 'misconfigured') {
    return <MisconfiguredScreen error={bootError} />;
  }

  return (
    <SafeAreaProvider>
      <RootErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <NotificationDeepLinks>
              <ThemedSafeArea>
                <ThemedStack />
                <ToastViewport />
              </ThemedSafeArea>
            </NotificationDeepLinks>
          </ThemeProvider>
        </QueryClientProvider>
      </RootErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
});

// NOTE: <GestureHandlerRootView> is required at the root for `@gorhom/bottom-sheet`
// to receive gestures. We omit it here because (1) no screen mounts a <Sheet> yet
// and (2) gesture-handler's New Architecture requirement crashes in Expo Go SDK 54
// (TurboModule ABI mismatch). Re-add the wrapper alongside the first feature
// that actually renders a bottom sheet, in a dev-client build.
