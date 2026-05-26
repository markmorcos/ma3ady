// send-appointment-notification Edge Function (Deno).
//
// Triggered (today) by direct invocation from the report flows. The eventual
// pg_net trigger from `appointment_events` writes a queued `notifications`
// row that this function picks up. For idempotency, we skip if a queued/sent
// row already exists for (appointment_id, channel, event).

// deno-lint-ignore-file no-explicit-any
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import {
  getEmailDispatcher,
  getPushDispatcher,
  getWhatsappDispatcher,
  type DispatchVars,
  type Locale,
} from '../_shared/dispatchers/index.ts';
import { buildIcs } from '../_shared/ics.ts';
import { log } from '../_shared/log.ts';
import { emailContent, pushContent, whatsappParams } from '../_shared/templates.ts';
import { withLogging } from '../_shared/withLogging.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

type Input = {
  appointment_id: string;
  event: string;
  // Forwarded by `notify_appointment_event` from `appointment_events.by_user_id`
  // so we can suppress admin-side push when the actor is staff of the same
  // tenant. Absent for cron-driven reminder events and tolerated for legacy
  // triggers that pre-date migration 026.
  actor_user_id?: string | null;
};

const NOTIFY_EVENTS = new Set([
  'booked',
  'confirmed',
  'cancelled',
  'rescheduled',
  'reminder_24h',
  'reminder_1h',
  'admin_booked',
  'admin_rescheduled',
  'admin_cancelled',
]);

// Customer events that trigger a sibling admin push. `confirmed` is staff-
// originated (the customer doesn't confirm their own appointment) and the
// reminder events are system-originated, so neither belongs here.
const ADMIN_SIBLING_EVENT: Record<string, string> = {
  booked: 'admin_booked',
  rescheduled: 'admin_rescheduled',
  cancelled: 'admin_cancelled',
};

const STAFF_ROLES = new Set(['owner', 'admin', 'staff']);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function formatDateTime(iso: string, timezone: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar' : 'en-GB', {
    timeZone: timezone,
    weekday: 'long',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

function base64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

Deno.serve(
  withLogging('send-appointment-notification', async (req, { requestId }) => {
    if (req.method !== 'POST') {
      return jsonResponse({ error: 'method_not_allowed' }, 405);
    }
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: 'not_configured' }, 500);
    }

    let body: Input;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: 'invalid_json' }, 400);
    }
    if (!body.appointment_id || !body.event) {
      return jsonResponse({ error: 'missing_fields' }, 400);
    }
    if (!NOTIFY_EVENTS.has(body.event)) {
      return jsonResponse({ ok: true, skipped: 'no_notification_for_event' });
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    try {
      await admin.rpc('set_app_context' as any, {
        p_request_id: requestId,
        p_is_guest_token: false,
      } as any);
    } catch {
      /* best-effort */
    }

    const { data: appt, error: apptErr } = await admin
      .from('appointments')
      .select(
        'id, tenant_id, service_id, user_id, guest_contact_id, starts_at, ends_at, status',
      )
      .eq('id', body.appointment_id)
      .single();
    if (apptErr || !appt) {
      return jsonResponse({ error: 'appointment_not_found' }, 404);
    }

    const { data: tenant } = await admin
      .from('tenants')
      .select('name, timezone, default_locale, slug')
      .eq('id', appt.tenant_id)
      .single();
    const { data: service } = await admin
      .from('services')
      .select('name, duration_minutes')
      .eq('id', appt.service_id)
      .single();

    type RecipientShape = {
      email: string | null;
      phone: string | null;
      name: string;
      locale: Locale;
    };
    let recipient: RecipientShape | null = null;
    if (appt.user_id) {
      const { data: profile } = await admin
        .from('profiles')
        .select('full_name, locale')
        .eq('id', appt.user_id)
        .single();
      const { data: { user } = { user: null } } = await admin.auth.admin.getUserById(appt.user_id);
      recipient = {
        email: user?.email ?? null,
        phone: null,
        name: profile?.full_name ?? user?.email ?? 'there',
        locale: ((profile?.locale ?? tenant?.default_locale ?? 'en') as Locale) ?? 'en',
      };
    } else if (appt.guest_contact_id) {
      const { data: guest } = await admin
        .from('guest_contacts')
        .select('name, email, phone, locale')
        .eq('id', appt.guest_contact_id)
        .single();
      if (guest) {
        recipient = {
          email: guest.email,
          phone: guest.phone,
          name: guest.name,
          locale: ((guest.locale ?? tenant?.default_locale ?? 'en') as Locale) ?? 'en',
        };
      }
    }

    // Tenant + service are required for any composition (customer or admin).
    // Recipient is required only for the customer-facing channels — admin push
    // can still fire when the appointment has no resolvable customer (e.g. a
    // legacy row with missing references) so admins aren't blind to it.
    if (!tenant || !service) {
      log({
        event: 'notification_skipped_missing_context',
        request_id: requestId,
        appointment_id: appt.id,
        has_tenant: Boolean(tenant),
        has_service: Boolean(service),
      });
      return jsonResponse({ ok: true, skipped: 'no_context' });
    }

    const tz = tenant.timezone ?? 'UTC';
    const customerLocale: Locale = recipient?.locale ?? ((tenant.default_locale as Locale) ?? 'en');
    const display = formatDateTime(appt.starts_at, tz, customerLocale);

    const vars: DispatchVars = {
      recipient_name: recipient?.name ?? '',
      tenant_name: tenant.name,
      service_name: service.name,
      starts_at_iso: appt.starts_at,
      starts_at_display: display,
      duration_minutes: service.duration_minutes,
    };

    // For admin templates downstream: the customer is the *subject* of the
    // message, not the recipient. Fall back to a non-empty string so an
    // appointment with a corrupted customer reference still produces a
    // usable admin push body.
    const customerName = recipient?.name ?? 'A customer';

    // Idempotency check: skip channels with an existing queued/sent row.
    const { data: existing } = await admin
      .from('notifications')
      .select('id, channel, status')
      .eq('appointment_id', appt.id)
      .eq('event', body.event);
    const sentChannels = new Set(
      (existing ?? [])
        .filter((r) => r.status === 'queued' || r.status === 'sent')
        .map((r) => r.channel),
    );

    const results: Record<string, { status: string; provider_id?: string; error?: string }> = {};

    // Admin events fire on the push channel only — no email, no whatsapp, no
    // customer-side push. Everything below the customer dispatch is gated on
    // this flag.
    const isAdminEvent = body.event.startsWith('admin_');

    // Email — always attempted if we have an address (customer channel only).
    if (!isAdminEvent && recipient?.email && !sentChannels.has('email')) {
      const { subject, text, html } = emailContent(body.event, recipient.locale, vars);
      const ics = buildIcs({
        uid: appt.id,
        startsAt: new Date(appt.starts_at),
        endsAt: new Date(appt.ends_at),
        summary: `${tenant.name} — ${service.name}`,
        description: text,
        tenantTimezone: tz,
      });

      const { data: row } = await admin
        .from('notifications')
        .insert({
          appointment_id: appt.id,
          channel: 'email',
          event: body.event,
          status: 'queued',
          payload: { subject, locale: recipient.locale },
        })
        .select('id')
        .single();
      try {
        const dispatcher = getEmailDispatcher();
        const r = await dispatcher.send({
          to: recipient.email,
          subject,
          html,
          text,
          attachments: [
            {
              filename: 'invite.ics',
              content: base64(ics),
              contentType: 'text/calendar',
            },
          ],
        });
        await admin
          .from('notifications')
          .update({
            status: 'sent',
            provider_id: r.provider_id,
            sent_at: new Date().toISOString(),
          })
          .eq('id', row?.id);
        results.email = { status: 'sent', provider_id: r.provider_id };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await admin
          .from('notifications')
          .update({ status: 'failed', error: msg })
          .eq('id', row?.id);
        results.email = { status: 'failed', error: msg };
      }
    }

    // WhatsApp — only if we have a phone number (customer channel only).
    if (!isAdminEvent && recipient?.phone && !sentChannels.has('whatsapp')) {
      const params = whatsappParams(body.event, recipient.locale, vars);
      // Meta-side templates are submitted under separate names per language
      // ('event_notification' for en, 'event_notification_ar' for ar) rather
      // than as translations under one name. Suffix the base from the env.
      const baseTemplate =
        Deno.env.get('WHATSAPP_TEMPLATE_NAME') ?? 'event_notification';
      const templateName =
        recipient.locale === 'ar' ? `${baseTemplate}_ar` : baseTemplate;
      const { data: row } = await admin
        .from('notifications')
        .insert({
          appointment_id: appt.id,
          channel: 'whatsapp',
          event: body.event,
          status: 'queued',
          payload: { template: templateName, params, locale: recipient.locale },
        })
        .select('id')
        .single();
      try {
        const dispatcher = getWhatsappDispatcher();
        const r = await dispatcher.send({
          to: recipient.phone,
          template: templateName,
          params,
          locale: recipient.locale,
        });
        await admin
          .from('notifications')
          .update({
            status: 'sent',
            provider_id: r.provider_id,
            sent_at: new Date().toISOString(),
          })
          .eq('id', row?.id);
        results.whatsapp = { status: 'sent', provider_id: r.provider_id };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await admin
          .from('notifications')
          .update({ status: 'failed', error: msg })
          .eq('id', row?.id);
        results.whatsapp = { status: 'failed', error: msg };
      }
    }

    // Push (customer-side) — fan out to every active native device for the
    // recipient. Guest bookings (no `user_id`) and signed-in users with no
    // registered devices skip cleanly without writing a `failed` row —
    // absence of a device is not a delivery failure. Web tokens are excluded
    // until web push ships. Admin events use the dedicated block below.
    if (!isAdminEvent && !sentChannels.has('push') && appt.user_id && recipient) {
      const { data: tokens } = await admin
        .from('push_tokens')
        .select('id, token')
        .eq('user_id', appt.user_id)
        .eq('active', true)
        .in('platform', ['ios', 'android']);

      if (tokens && tokens.length > 0) {
        const { title, body: pushBody } = pushContent(body.event, recipient.locale, vars);
        // `notificationHandler.native.ts` keys deep-link routing off
        // `appointmentId`; keep the contract here.
        const pushData = { appointmentId: appt.id, event: body.event };

        const { data: row } = await admin
          .from('notifications')
          .insert({
            appointment_id: appt.id,
            channel: 'push',
            event: body.event,
            status: 'queued',
            payload: {
              title,
              body: pushBody,
              locale: recipient.locale,
              deliveries: [],
            },
          })
          .select('id')
          .single();

        const dispatcher = getPushDispatcher();
        type Delivery = {
          token_id: string;
          status: 'sent' | 'failed';
          provider_id?: string;
          error?: string;
        };
        const deliveries: Delivery[] = await Promise.all(
          tokens.map(async (t): Promise<Delivery> => {
            try {
              const r = await dispatcher.send({
                to: t.token,
                title,
                body: pushBody,
                data: pushData,
              });
              return { token_id: t.id, status: 'sent', provider_id: r.provider_id };
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              // Expo reports a permanently-invalid token via
              // `DeviceNotRegistered`; once that happens the token will never
              // succeed again, so mark it inactive to stop the retry loop.
              // `expo_push_invalid_token` is our own pre-flight check for a
              // value that isn't shaped like an Expo token at all.
              if (msg.includes('DeviceNotRegistered') || msg === 'expo_push_invalid_token') {
                await admin.from('push_tokens').update({ active: false }).eq('id', t.id);
              }
              return { token_id: t.id, status: 'failed', error: msg };
            }
          }),
        );

        const firstSent = deliveries.find((d) => d.status === 'sent');
        const allFailed = !firstSent;
        const errorSummary = deliveries
          .map((d) => d.error)
          .filter((e): e is string => Boolean(e))
          .join('; ')
          .slice(0, 500);

        await admin
          .from('notifications')
          .update({
            status: allFailed ? 'failed' : 'sent',
            provider_id: firstSent?.provider_id ?? null,
            sent_at: firstSent ? new Date().toISOString() : null,
            error: allFailed ? errorSummary : null,
            payload: {
              title,
              body: pushBody,
              locale: recipient.locale,
              deliveries,
            },
          })
          .eq('id', row?.id);

        results.push = allFailed
          ? { status: 'failed', error: errorSummary }
          : { status: 'sent', provider_id: firstSent!.provider_id };
      }
    }

    // Admin push fan-out. Triggered as a sibling to customer-originated
    // booked / rescheduled / cancelled events: every owner / admin / staff
    // of the appointment's tenant who has an active native push token gets
    // a notification on their own surface, in their own locale.
    //
    // Suppressed when the action's actor is themselves a member of the
    // tenant (the actor already knows — they did the thing). The actor's
    // own token rows are also filtered out as defense-in-depth so an admin
    // who claims their own guest booking doesn't push to themselves.
    const adminEvent =
      ADMIN_SIBLING_EVENT[body.event] ??
      (body.event.startsWith('admin_') ? body.event : null);

    if (adminEvent) {
      const tenantDefaultLocale: Locale =
        ((tenant.default_locale as Locale) ?? 'en');

      let actorIsStaff = false;
      if (body.actor_user_id) {
        const { data: actorMembership } = await admin
          .from('memberships')
          .select('role')
          .eq('tenant_id', appt.tenant_id)
          .eq('user_id', body.actor_user_id)
          .maybeSingle();
        actorIsStaff =
          !!actorMembership?.role && STAFF_ROLES.has(actorMembership.role);
      }

      if (actorIsStaff) {
        log({
          event: 'notification_admin_skipped',
          request_id: requestId,
          appointment_id: appt.id,
          admin_event: adminEvent,
          reason: 'actor_is_staff',
        });
      } else {
        // `admin_rescheduled` deliberately bypasses the dedupe rule — each
        // reschedule is independently actionable for staff and they want one
        // push per move. The other admin events respect the existing
        // (appointment_id, channel, event) idempotency.
        const allowDuplicate = adminEvent === 'admin_rescheduled';
        const { data: existingAdmin } = await admin
          .from('notifications')
          .select('id, status')
          .eq('appointment_id', appt.id)
          .eq('channel', 'push')
          .eq('event', adminEvent);
        const alreadySent =
          !allowDuplicate &&
          (existingAdmin ?? []).some(
            (r) => r.status === 'queued' || r.status === 'sent',
          );

        if (!alreadySent) {
          const { data: members } = await admin
            .from('memberships')
            .select('user_id')
            .eq('tenant_id', appt.tenant_id)
            .in('role', ['owner', 'admin', 'staff']);

          const memberIds = (members ?? [])
            .map((m) => m.user_id)
            .filter((id) => id && id !== body.actor_user_id);

          if (memberIds.length > 0) {
            const [tokensResult, profilesResult] = await Promise.all([
              admin
                .from('push_tokens')
                .select('id, user_id, token')
                .in('user_id', memberIds)
                .eq('active', true)
                .in('platform', ['ios', 'android']),
              admin
                .from('profiles')
                .select('id, locale')
                .in('id', memberIds),
            ]);

            const adminTokens = tokensResult.data ?? [];

            if (adminTokens.length > 0) {
              const localeByUser = new Map<string, Locale>();
              for (const p of profilesResult.data ?? []) {
                if (p.locale === 'ar' || p.locale === 'en') {
                  localeByUser.set(p.id, p.locale);
                }
              }

              const adminVars: DispatchVars = {
                ...vars,
                customer_name: customerName,
              };

              const { data: adminRow } = await admin
                .from('notifications')
                .insert({
                  appointment_id: appt.id,
                  channel: 'push',
                  event: adminEvent,
                  status: 'queued',
                  payload: {
                    locale_default: tenantDefaultLocale,
                    deliveries: [],
                  },
                })
                .select('id')
                .single();

              const dispatcher = getPushDispatcher();
              type AdminDelivery = {
                token_id: string;
                user_id: string;
                locale: Locale;
                status: 'sent' | 'failed';
                provider_id?: string;
                error?: string;
              };

              const adminDeliveries: AdminDelivery[] = await Promise.all(
                adminTokens.map(async (t): Promise<AdminDelivery> => {
                  const recipientLocale: Locale =
                    localeByUser.get(t.user_id) ?? tenantDefaultLocale;
                  const localizedDisplay = formatDateTime(
                    appt.starts_at,
                    tz,
                    recipientLocale,
                  );
                  const { title, body: pushBody } = pushContent(
                    adminEvent,
                    recipientLocale,
                    { ...adminVars, starts_at_display: localizedDisplay },
                  );
                  try {
                    const r = await dispatcher.send({
                      to: t.token,
                      title,
                      body: pushBody,
                      data: {
                        appointmentId: appt.id,
                        event: adminEvent,
                        tenantId: appt.tenant_id,
                        route: `/(admin)/appointment/${appt.id}`,
                      },
                    });
                    return {
                      token_id: t.id,
                      user_id: t.user_id,
                      locale: recipientLocale,
                      status: 'sent',
                      provider_id: r.provider_id,
                    };
                  } catch (err) {
                    const msg = err instanceof Error ? err.message : String(err);
                    if (
                      msg.includes('DeviceNotRegistered') ||
                      msg === 'expo_push_invalid_token'
                    ) {
                      await admin
                        .from('push_tokens')
                        .update({ active: false })
                        .eq('id', t.id);
                    }
                    log({
                      event: 'expo_push_ticket_error',
                      level: 'error',
                      recipient_kind: 'admin',
                      appointment_id: appt.id,
                      admin_event: adminEvent,
                      token_id: t.id,
                      error: msg,
                    });
                    return {
                      token_id: t.id,
                      user_id: t.user_id,
                      locale: recipientLocale,
                      status: 'failed',
                      error: msg,
                    };
                  }
                }),
              );

              const adminFirstSent = adminDeliveries.find(
                (d) => d.status === 'sent',
              );
              const adminAllFailed = !adminFirstSent;
              const adminErrorSummary = adminDeliveries
                .map((d) => d.error)
                .filter((e): e is string => Boolean(e))
                .join('; ')
                .slice(0, 500);

              await admin
                .from('notifications')
                .update({
                  status: adminAllFailed ? 'failed' : 'sent',
                  provider_id: adminFirstSent?.provider_id ?? null,
                  sent_at: adminFirstSent ? new Date().toISOString() : null,
                  error: adminAllFailed ? adminErrorSummary : null,
                  payload: {
                    locale_default: tenantDefaultLocale,
                    customer_name: customerName,
                    deliveries: adminDeliveries,
                  },
                })
                .eq('id', adminRow?.id);

              results[adminEvent] = adminAllFailed
                ? { status: 'failed', error: adminErrorSummary }
                : { status: 'sent', provider_id: adminFirstSent!.provider_id };
            } else {
              log({
                event: 'notification_admin_skipped',
                request_id: requestId,
                appointment_id: appt.id,
                admin_event: adminEvent,
                reason: 'no_admin_devices',
              });
            }
          } else {
            log({
              event: 'notification_admin_skipped',
              request_id: requestId,
              appointment_id: appt.id,
              admin_event: adminEvent,
              reason: 'no_admin_members',
            });
          }
        }
      }
    }

    return jsonResponse({ ok: true, request_id: requestId, results });
  }),
);
