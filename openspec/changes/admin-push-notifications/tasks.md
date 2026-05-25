## 1. Database

- [ ] 1.1 Write `supabase/migrations/026_notify_appointment_event_with_actor.sql` that `create or replace`s `public.notify_appointment_event()` so the JSON body of the `net.http_post` call also includes `'actor_user_id', new.by_user_id`. Everything else (event mapping, vault lookup, exception handling) is preserved verbatim.
- [ ] 1.2 Re-create the `notify_on_appointment_event` trigger (drop-and-recreate is unchanged; only the function body moves).
- [ ] 1.3 Apply locally via `supabase db reset` and confirm the existing `supabase/tests/notifications.test.sql` still passes (it already covers the customer path; this migration must not regress it).
- [ ] 1.4 Add a `supabase/tests/admin_push_dispatch.sql` SQL test scaffold that asserts the trigger now includes `actor_user_id` in `net.http_post`'s body (use `net.http_request_queue` introspection — same pattern as existing trigger tests if present, otherwise document the limitation and rely on Edge Function tests).

## 2. Edge Function — recipient resolution

- [ ] 2.1 Extend the `Input` type in `supabase/functions/send-appointment-notification/index.ts` with `actor_user_id?: string | null`.
- [ ] 2.2 Extend `NOTIFY_EVENTS` to include `'admin_booked'`, `'admin_rescheduled'`, `'admin_cancelled'`.
- [ ] 2.3 After resolving `tenant` and before the customer-side fan-out, branch on the incoming `body.event`. For the customer events (`booked`, `rescheduled`, `cancelled`), also compute the *admin sibling event* (`admin_booked`, etc.) and dispatch it in the same request — the trigger fires once per customer event, the function does both sides.
- [ ] 2.4 Add `resolveAdminRecipients(admin: SupabaseClient, tenantId: string, actorUserId: string | null)` helper. Queries `memberships` for `tenant_id = tenantId AND role IN ('owner','admin','staff')`, then `push_tokens` for those user_ids where `active = true AND platform IN ('ios','android')`. Exclude rows belonging to `actorUserId` when non-null. Returns `Array<{ user_id, token_id, token, locale }>` with locale joined from `profiles` (one batched query, not N).
- [ ] 2.5 Skip the admin dispatch entirely when the actor is a staff member of the same tenant — that's an admin-originated action, not a customer-originated one. The resolver returning an empty array also short-circuits the dispatch.

## 3. Edge Function — admin fan-out

- [ ] 3.1 New helper `dispatchAdminPush(adminEvent, recipients, contextVars)` modelled on the customer push block from the preceding fix. One `notifications` row per `(appointment_id, channel='push', event=adminEvent)` with `payload.deliveries[]` aggregating per-device results.
- [ ] 3.2 Compose per-recipient: each admin's `locale` (from `profiles`, falling back to `tenants.default_locale`) drives template selection inside the loop. One `title`/`body` pair per locale, not per device.
- [ ] 3.3 Set `data` payload to `{ appointmentId, event: adminEvent, route: '/(admin)/appointment/<id>', tenantId }`. The `route` key takes precedence in `notificationHandler.native.ts` and deep-links to the admin surface.
- [ ] 3.4 Mark `DeviceNotRegistered` tokens inactive (same predicate the customer path uses). Identical hygiene.
- [ ] 3.5 Allow duplicate `admin_rescheduled` rows: skip the `(appointment_id, channel, event)` dedupe check *only* for the three admin events. The customer-side dedupe is untouched.

## 4. Templates

- [ ] 4.1 In `supabase/functions/_shared/templates.ts`, extend the `SUBJECTS` map with `admin_booked` / `admin_rescheduled` / `admin_cancelled` for both `en` and `ar`:
  - en: "New booking", "Booking rescheduled", "Booking cancelled"
  - ar: "حجز جديد", "تم تغيير الحجز", "تم إلغاء الحجز"
- [ ] 4.2 Extend `bodyEn` and `bodyAr` with leading single-line bodies (admin push uses the first line only):
  - en booked: `${customer_name} booked ${service_name} for ${starts_at_display}.`
  - en rescheduled: `${customer_name} moved their ${service_name} appointment to ${starts_at_display}.`
  - en cancelled: `${customer_name} cancelled their ${service_name} on ${starts_at_display}.`
  - ar equivalents (preserve `${...}` interpolation, mirror tone of existing customer templates).
- [ ] 4.3 Extend `DispatchVars` with `customer_name?: string`. Required for admin events; undefined-safe for customer events.
- [ ] 4.4 Add a parity assertion (or reuse the existing locale-parity test pattern) ensuring every admin event has both en and ar entries.

## 5. Email / WhatsApp parity

- [ ] 5.1 No admin email. No admin WhatsApp. Explicitly skip both channels for the three new event ids — push only. Add an early `if` in the email / whatsapp blocks: `if (body.event.startsWith('admin_')) continue;`. (Or guard at the top once the channel is decided.)

## 6. Forwarding `customer_name`

- [ ] 6.1 In the recipient-resolution block of `send-appointment-notification`, compute `customer_name` from the appointment's customer (`profiles.full_name` if `user_id`, else `guest_contacts.name`). Already resolved as `recipient.name` for the customer-side path — pass it into `contextVars.customer_name` before composing admin templates.
- [ ] 6.2 When the appointment has no resolvable customer (corrupt row, no `user_id` and no `guest_contact_id`), still attempt admin push with `customer_name = 'A customer'` (or `t('admin.notifications.unknownCustomer')` equivalent if a string table reads better). Admin notify is too valuable to silently drop on a soft-missing recipient name.

## 7. Tests

- [ ] 7.1 No new Jest coverage for the Edge Function (no existing precedent; the repo's edge function suite is empty). Document this in the task and call it out as a follow-up.
- [ ] 7.2 If feasible, add a Deno `Deno.test` file at `supabase/functions/send-appointment-notification/index.test.ts` mocking `createClient` and asserting:
  - admin events skip when `actor_user_id` is a staff member of the tenant
  - admin events fire when `actor_user_id` is null (guest)
  - admin events fire when `actor_user_id` is the appointment's customer (signed in but not staff)
  - per-recipient locale resolution picks the admin's locale, not the customer's
- [ ] 7.3 SQL test in `supabase/tests/notifications.test.sql` (or a new file): a customer booking via `book_appointment` produces an `appointment_events` row with `by_user_id IS NULL`; verifying the trigger's payload (where introspectable) carries that through.

## 8. Manual QA

- [ ] 8.1 With `PUSH_DISPATCHER=mock` in preview, book an appointment as a guest, verify a `notifications` row with `event = 'admin_booked'` is written and the `payload.deliveries` array lists every tenant member with an active token.
- [ ] 8.2 As a staff member, book a walk-in via `book_appointment_as_staff` — verify NO `admin_booked` row is written (the actor is staff).
- [ ] 8.3 As a signed-in customer (not staff), book via the public surface — verify an `admin_booked` row IS written.
- [ ] 8.4 With `PUSH_DISPATCHER=real` against a tenant with at least two admin devices, repeat 8.1; tap one of the resulting pushes and confirm the app routes to `/(admin)/appointment/[id]`, not `/(app)/bookings/[id]`.
- [ ] 8.5 Reschedule the same appointment twice in 30 seconds via the customer manage-token flow; confirm two `admin_rescheduled` rows exist and two pushes arrive (dedupe is intentionally skipped for admin events).
- [ ] 8.6 Cancel as a guest via manage-token; confirm `admin_cancelled` fires.

## 9. Observability

- [ ] 9.1 The existing `log()` calls in the dispatcher and Edge Function cover the new code paths by extension. Confirm `expo_push_ticket_error` events that arrive via the admin fan-out are tagged distinguishably (include `recipient_kind: 'admin'` in the log meta where the fan-out happens).
- [ ] 9.2 Add a `notification_admin_skipped` log event when the dispatcher decides not to fan out (actor is staff, or no admin tokens) so the production logs surface "we didn't push" deliberately, not silently.
