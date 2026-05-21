import { Stack } from 'expo-router';
import { RouteErrorBoundary } from '@/components/RouteErrorBoundary';
import { useTheme } from '@/design/ThemeProvider';

export default function ManageLayout() {
  const theme = useTheme();
  // /manage/[token] is the guest-facing surface reached by tapping the
  // appointment manage link (in confirmation email / share). It runs
  // outside the (public)/(app)/(auth) groups so it needs its own Stack
  // + error boundary instead of inheriting from a parent. Width matches
  // the public booking column so the surfaces feel cohesive.
  return (
    <RouteErrorBoundary>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: {
            backgroundColor: theme.colors.bg,
            alignSelf: 'center',
            width: '100%',
            maxWidth: 640,
          },
        }}
      />
    </RouteErrorBoundary>
  );
}
