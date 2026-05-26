## Context

The customer push path was fixed in the preceding change on this branch — `send-appointment-notification` now looks up `push_tokens` for `appt.user_id`, fans out across active native devices, marks `DeviceNotRegistered` tokens inactive, and writes a single audit row per `(appointment_id, channel, event)` with per-device deliveries in `payload.deliveries`. That cleared the immediate "no push has ever succeeded in prod" bug and produced a clean pattern (one audit row, fan-out details inline) that this change reuses verbatim for admin push.

Per `project.md` §1d and §2, every notification attempt MUST be auditable and the dispatcher MUST be mock-toggleable per channel. This change introduces no new infrastructure — it adds events, a recipient-resolution branch, and templates. The trigger → Edge Function → dispatcher pipeline (migrations 015, 016, 019) absorbs everything else.

The trigger in migration 019 already maps `appointment_events.event_type` to a notification event (`created` → `booked`, `status_changed → cancelled/confirmed`, `rescheduled` → `rescheduled`) and POSTs `{appointment_id, event}` to the Edge Function. The function reads each, composes content per the recipient's locale, fans across channels.

What's missing today is the originator. The trigger has `new.by_user_id` (the actor who caused the `appointment_events` row, captured via `auth.uid()` inside the appointment trigger functions) but throws it away. Without that, the dispatcher can't tell whether an action came from the customer (notify admins) or a staff member (don't — they did it themselves).

## Goals / Non-Goals

**Goals:**
- Admins / owners / staff receive a push on their registered devices the moment a customer creates, reschedules, or cancels an appointment in their tenant.
- The push body is rich enough that the recipient can act (or decide not to) without opening the app — customer name, service, time.
- Tap routes directly to the admin appointment screen, not the customer one.
- Staff actions don't notify the actor themselves, and don't notify other staff in v1 (multi-staff coordination is a separate problem).
- Mock dispatcher mode keeps full parity for dev / preview.

**Non-Goals:**
- Per-member preferences (opt-out toggles, quiet hours). Open question in §7, deliberately deferred.
- Email or WhatsApp to admins. Push only — admins live in the app, the existing audit log already records every change for after-the-fact review.
- Notifying admins about reminders (T-24h / T-1h). Those are customer-facing.
- New event types from the admin side (admin-rescheduled-by-staff, etc.). Out of scope; the customer already gets that channel via the existing `rescheduled` event.
- Web push. Native only — admins use the native admin app per `project.md` §2.

## Decisions

### 1. New event ids `admin_booked`, `admin_rescheduled`, `admin_cancelled` — not a `recipient_kind` column

The notifications table is keyed on `(appointment_id, channel, event)` for idempotency (per the existing notifications spec). Adding a `recipient_kind text` column to disambiguate customer-vs-admin notifications for the same `event` would force a schema migration on a hot table and break the existing dedupe index.

Distinct event ids sidestep that entirely:
- Customer `booked` and admin `admin_booked` are independent rows. Either can fire, fail, retry, succeed independently.
- The dedupe index `(appointment_id, channel, event)` already does the right thing for the new ids.
- A future "this admin already saw the push, don't re-fan-out on retry" optimisation can live in the `payload.deliveries` array exactly the way it does for customer push today.

**Alternative considered:** a single `event = 'booked'` with `recipient_kind in ('customer', 'admin')`. Rejected for the schema-migration cost above and because two separate rows in the audit log read cleaner ("we sent the customer X and the admin Y") than one row with a discriminator.

### 2. Trigger sends `actor_user_id`, dispatcher decides

The `notify_appointment_event()` trigger already has `new.by_user_id` (the `appointment_events` row's `by_user_id`, captured via `auth.uid()` at insert time inside `handle_appointment_status_change`). Forwarding it as `actor_user_id` in the POST body costs one line in the trigger and gives the dispatcher exactly enough to decide:

- `actor_user_id IS NULL` → guest token action (book via `book_appointment`, reschedule/cancel via `/manage/[token]`). Notify admins.
- `actor_user_id = appt.user_id` AND the actor has no `owner|admin|staff` membership in `appt.tenant_id` → authenticated customer. Notify admins.
- `actor_user_id` has `role IN ('owner', 'admin', 'staff')` in `appt.tenant_id` → staff action. Skip admin push (suppress event entirely; don't even insert an `admin_*` row).
- Field missing (cron path) → treat as system. Skip admin push.

The actor themselves is also excluded from the admin fan-out, even if they qualify (defensive — covers the edge where an admin claims their own guest booking).

**Alternative considered:** put the originator decision in SQL and emit either `booked` or `admin_booked` from the trigger. Rejected because (a) the trigger would need to query `memberships`, growing its blast radius and lock surface for every appointment write, and (b) it pushes business logic that already lives in the dispatcher (which channel, which locale, which template) one layer deeper for no compositional benefit.

### 3. Fan-out via the same `push_tokens` pattern from the customer fix

For each qualifying admin/owner/staff member of `appt.tenant_id`, look up `push_tokens WHERE user_id = m.user_id AND active = true AND platform IN ('ios','android')` and dispatch per device. The audit row aggregates everything in `payload.deliveries`, marking sent if at least one device received the push. `DeviceNotRegistered` → token inactive — same hygiene the customer path already does.

Empty fan-out (no admin has a registered device) → skip cleanly, no `failed` row. Same rule as the customer path: absence of a device is not a delivery failure.

### 4. Tap deep-links to `/(admin)/appointment/[id]` via the `route` override

`notificationHandler.native.ts` already understands a `route` key in the data payload and prefers it over the `appointmentId` shortcut when present. Admin pushes set `route: '/(admin)/appointment/<id>'`; customer pushes keep setting `appointmentId` and route to `/(app)/bookings/<id>`. No client code change required.

**Risk:** the same physical device can be signed in as an admin in tenant A and a customer in tenant B. The `route` override resolves it correctly — the push knows which surface it's for at compose time.

### 5. Bilingual templates extend the existing `SUBJECTS` / `bodyEn` / `bodyAr` maps

New keys: `admin_booked`, `admin_rescheduled`, `admin_cancelled` in both `SUBJECTS.en` / `SUBJECTS.ar` and the body switches. `pushContent()` already takes the first line of the body, so the admin body string just needs a leading sentence with the customer + service + time.

`DispatchVars` is extended with an optional `customer_name?: string` for the admin-side composition. The customer-side compose path ignores it; admin-side requires it.

The locale resolution uses the *admin's* profile locale, not the customer's — admins want their own language. Falls back to `tenants.default_locale`. This is a per-recipient resolution inside the fan-out loop, not a once-per-notification decision.

### 6. Idempotency under reschedule races

A customer rescheduling twice in quick succession produces two `appointment_events` rows of type `rescheduled`, both triggering a POST. The existing idempotency check on `(appointment_id, channel, event)` would coalesce them into a single push — which is wrong for admin awareness ("they moved it again, now to 3pm").

Two options:
- Suffix the event id with the appointment's current `starts_at` epoch (`admin_rescheduled_1716657600`). Idempotent per-time, audit-noisy, breaks dedupe-by-event-name.
- Allow duplicates for `admin_rescheduled` specifically: in the dispatcher, skip the dedupe check for the admin events. Audit shows two rows, admin gets two pushes.

The second is cleaner for v1 (admins genuinely want the second notification) and trivially reversible later if it becomes spam. Idempotency on the customer side is unchanged.

### 7. No per-member opt-out in v1

Every owner / admin / staff member of a tenant who has an active native push token gets the push. A future change adds `membership_notification_prefs(membership_id, channel, event_kind, enabled)` keyed table with a checkbox UI under admin settings, plus a default-on policy. Out of scope here — but the spec deltas leave room (no requirement names a specific member list, only "every member with `role IN (owner, admin, staff)`").

## Risks / Trade-offs

- **Notification spam on rapid reschedules** → mitigated by §6 (we let `admin_rescheduled` duplicate intentionally) but admins of a busy salon may get five pushes in a minute. Worth surfacing the opt-out work as the immediate follow-up.
- **Cross-tenant leak via shared device** → the admin push payload carries `tenantId` + `appointmentId`. If an admin signs out of tenant A and the push arrives after, tapping it deep-links to an appointment the user can no longer see — the existing route renders a "not authorised" empty state cleanly. Verified path; not a regression.
- **Trigger blast radius** → forwarding `by_user_id` adds zero queries to the trigger; the only change is the JSON body of the `pg_net` POST. Same exception handling, same skip-on-missing-secret behaviour.
- **Locale resolution cost** → fan-out per admin adds one `profiles` read per recipient. At v1 tenant sizes (≤ ~10 staff) this is negligible. Coalesce into a single `select id, locale from profiles where id = ANY(...)` query for cleanliness.
- **Admin who is also the appointment's `user_id`** → covered: they're excluded from fan-out via the actor-self check (or via the "admin booked it themselves" branch). No double-push to the same device.

## Migration Plan

1. Apply migration `026_notify_appointment_event_with_actor.sql` (re-creates `notify_appointment_event()` to add `actor_user_id` to the POST body — additive, the Edge Function ignores fields it doesn't understand if rolled out before the function update).
2. Deploy the updated Edge Function (`send-appointment-notification`). Customer push path is unchanged; admin path is purely additive.
3. No app build required — `notificationHandler.native.ts` already supports the `route` override.
4. Roll back: re-apply the pre-026 `notify_appointment_event()` body. The Edge Function tolerates a missing `actor_user_id` (treats it as system → skip admin push).

## Open Questions

- **Per-member opt-out** — when (not whether) it lands. Default-on is right; the toggle is a follow-up change.
- **Notification grouping** — iOS / Android both support thread-id grouping. Worth setting `thread_id = appointmentId` on the Expo message so a rescheduled-then-cancelled appointment collapses into one stack on the notification shade. Cheap, but distinct from this change — flag for a follow-up.
- **Confirmed event** — should `confirmed` (a staff-driven status change) ever fan-out to anyone? Today it fires customer-side. No admin-side need surfaces from the user's framing; leaving it out.
- **Web push for admins** — same deferred capability as web push generally. Not in this change.
