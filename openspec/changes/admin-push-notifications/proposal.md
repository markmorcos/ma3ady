## Why

Customers can create, reschedule, and cancel appointments themselves — through the public `/(public)/t/[tenantSlug]` flow or the `/manage/[token]` deep link — but the tenant staff who actually run the day get no real-time signal that anything happened. They find out the next time they open the admin app and refresh the Today tab. For a small business that lives or dies by reacting to "the 4pm just cancelled", that latency is a problem; an owner will close the app, miss the window to fill the slot, and lose the revenue.

The customer push path is now functional (it fan-outs to active `push_tokens` per appointment user via the Edge dispatcher), but it only ever fires at the *customer*. There is no path that fans out to the tenant's owners / admins / staff when a customer-originated action lands.

## What Changes

- Add three new notification events — `admin_booked`, `admin_rescheduled`, `admin_cancelled` — that fire alongside (not instead of) the existing customer-facing events. They share the dispatcher, the `notifications` audit table, and the idempotency key shape.
- Extend the `notify_appointment_event()` trigger to forward the originating `by_user_id` to the Edge Function so the dispatcher can decide whether the action was customer-originated (notify admins) or staff-originated (skip — the actor already knows).
- Extend `send-appointment-notification` to fan out admin events to every active `push_tokens` row belonging to a member of `appt.tenant_id` with `role IN ('owner', 'admin', 'staff')`, excluding the actor themselves when known.
- Add bilingual push templates ("New booking" / "حجز جديد", "Booking rescheduled" / "تم تغيير الحجز", "Booking cancelled" / "تم إلغاء الحجز") with bodies that include the customer name + service + time so the recipient can act without opening the app.
- Tap target: admin pushes deep-link to `/(admin)/appointment/[id]` via the existing `route` override on the `notificationHandler.native.ts` payload — no client-side handler change required.

Reminders (`reminder_24h`, `reminder_1h`) stay customer-only.

## Capabilities

### Modified Capabilities
- `notifications`: adds three admin-targeted events, an originator-aware fan-out for push, and a new "skip if actor is staff" rule.

## Impact

- **Database**: one migration. Modifies `notify_appointment_event()` to include `actor_user_id` in the JSON body it POSTs to the Edge Function. No new tables, no new columns, no policy changes.
- **Edge Function**: `send-appointment-notification/index.ts` gains an admin-recipient branch keyed on `appt.tenant_id` + the new `actor_user_id` input field. Falls back to current customer-only behaviour when `actor_user_id` is omitted (forward-compatible with the cron path).
- **Templates**: `pushContent()` learns three new event ids; new strings under existing en/ar maps. No new files.
- **App code**: zero. `notificationHandler.native.ts` already honours a `route` payload override; admin pushes just set it.
- **No breaking changes** for customers, guests, the public booking RPC, the customer push path, or the existing email/WhatsApp templates.
