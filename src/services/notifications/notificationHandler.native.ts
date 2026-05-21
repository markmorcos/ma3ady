// Foreground display + tap-to-deep-link wiring for Expo push notifications.
// Mounted once at root layout via `useNotificationDeepLink()`. The Edge
// Function dispatcher sets a `data` payload on each push; this file is the
// single place that decides what tapping such a notification does.

import { router } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

type DeepLinkPayload = {
  // Set by the dispatcher when the push is about a specific appointment.
  bookingId?: string;
  appointmentId?: string;
  // Free-form override for future surfaces (e.g. `/admin/appointment/<id>`).
  route?: string;
};

function routeFromPayload(data: unknown): void {
  if (!data || typeof data !== 'object') return;
  const payload = data as DeepLinkPayload;
  const route = typeof payload.route === 'string' ? payload.route : null;
  if (route && route.startsWith('/')) {
    router.push(route as Parameters<typeof router.push>[0]);
    return;
  }
  const apptId = payload.appointmentId ?? payload.bookingId;
  if (typeof apptId === 'string' && apptId.length > 0) {
    router.push({
      pathname: '/(app)/bookings/[id]',
      params: { id: apptId },
    });
  }
}

export function useNotificationDeepLink(): void {
  useEffect(() => {
    // Cold start: the OS launched the app from a notification tap. Honour
    // that intent on first paint.
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) routeFromPayload(response.notification.request.content.data);
    });

    // Warm taps while the app is already running.
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      routeFromPayload(response.notification.request.content.data);
    });
    return () => sub.remove();
  }, []);
}
