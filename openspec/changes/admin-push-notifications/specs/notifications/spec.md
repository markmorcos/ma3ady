## ADDED Requirements

### Requirement: Admin push SHALL fire on customer-originated booking, reschedule, and cancellation

For each customer-originated `appointment_events` row of type `created`, `rescheduled`, or `status_changed → cancelled`, the dispatcher SHALL emit a sibling push notification keyed under a distinct event id (`admin_booked`, `admin_rescheduled`, `admin_cancelled`) targeted at every owner / admin / staff member of `appointments.tenant_id` who has at least one active row in `push_tokens` (`platform IN ('ios','android')`).

The customer-facing notification (`booked`, `rescheduled`, `cancelled`) is NOT replaced — both fire independently, are recorded as separate `notifications` rows, and follow their own dedupe rules.

#### Scenario: guest books via the public surface
- **GIVEN** the tenant `acme` has two staff members, each with one active iOS `push_tokens` row
- **WHEN** a guest books an appointment through the public `/(public)/t/acme` flow
- **THEN** a `notifications` row exists with `(channel='push', event='admin_booked', status='sent')`
- **AND** `payload.deliveries` contains two entries, one per staff token, each `status='sent'` with a `provider_id`
- **AND** the customer-facing `(channel='push', event='booked')` row is NOT affected by this requirement

#### Scenario: signed-in customer reschedules via manage-token
- **GIVEN** a customer holds a valid manage token for their appointment in tenant `acme`
- **WHEN** the customer reschedules to a new time
- **THEN** a `notifications` row exists with `(channel='push', event='admin_rescheduled')` targeting `acme`'s staff
- **AND** the row's `payload.body` mentions the customer's name and the new time

#### Scenario: guest cancels via manage-token
- **GIVEN** a guest opens `/manage/[token]` and cancels
- **WHEN** the cancellation transitions the appointment to `cancelled`
- **THEN** a `notifications` row exists with `(channel='push', event='admin_cancelled')` targeting `acme`'s staff

### Requirement: Admin push SHALL NOT fire when the actor is staff of the same tenant

When `appointment_events.by_user_id` resolves to a user with `role IN ('owner', 'admin', 'staff')` in `appointments.tenant_id`, the dispatcher MUST suppress the corresponding `admin_*` notification entirely — no `notifications` row is inserted for the admin event. The customer-side notification is unaffected.

#### Scenario: staff member creates an appointment via book-on-behalf
- **GIVEN** a signed-in staff member of `acme` invokes `book_appointment_as_staff`
- **WHEN** the appointment row is inserted (`appointment_events.by_user_id = staff.id`)
- **THEN** no `notifications` row is created with `event = 'admin_booked'`
- **AND** the customer-side `event = 'booked'` row still fires (the customer still gets their confirmation)

#### Scenario: staff member cancels on behalf of a customer
- **GIVEN** a staff member opens the admin appointment surface and cancels
- **WHEN** the status transition fires
- **THEN** no `notifications` row is created with `event = 'admin_cancelled'`

#### Scenario: actor is the appointment's customer, not staff
- **GIVEN** a signed-in customer who has no membership in the appointment's tenant
- **WHEN** they reschedule their own appointment
- **THEN** a `notifications` row IS created with `event = 'admin_rescheduled'` (the customer is not staff; the action is customer-originated)

### Requirement: Admin push SHALL deep-link to the admin appointment surface

Every dispatched admin push MUST carry a `data` payload containing `route = '/(admin)/appointment/<appointment_id>'`. The mobile client's `notificationHandler` honours the `route` override and routes the tap to that path instead of the default customer-side `/(app)/bookings/<id>`.

#### Scenario: admin taps a push for a freshly-booked appointment
- **GIVEN** an admin's device receives a notification with `data.route = '/(admin)/appointment/<id>'`
- **WHEN** the admin taps the push (warm or cold start)
- **THEN** the app navigates to `/(admin)/appointment/<id>`
- **AND** does NOT navigate to `/(app)/bookings/<id>`

### Requirement: Admin push body SHALL render in each recipient's own locale

Per-recipient locale resolution SHALL read from `profiles.locale` for each admin/owner/staff recipient, falling back to `tenants.default_locale`. The customer's locale is irrelevant to admin push composition — two staff members in the same tenant with different `profiles.locale` MUST receive correctly-localized titles and bodies in the same fan-out.

#### Scenario: mixed-locale staff
- **GIVEN** tenant `acme` has staff member A with `profiles.locale = 'ar'` and staff member B with `profiles.locale = 'en'`, both with active tokens
- **WHEN** a guest books an appointment
- **THEN** the push delivered to A's token uses Arabic copy (`حجز جديد` / Arabic body)
- **AND** the push delivered to B's token uses English copy (`New booking` / English body)
- **AND** both deliveries are recorded as `status='sent'` in the same `notifications` row's `payload.deliveries`

#### Scenario: admin with no locale set
- **GIVEN** an admin with `profiles.locale IS NULL`
- **WHEN** an admin push fires
- **THEN** the locale falls back to `tenants.default_locale`

### Requirement: Admin push body SHALL include customer name, service, and time

The body string for `admin_booked`, `admin_rescheduled`, and `admin_cancelled` MUST contain (a) the customer's display name (`profiles.full_name` for signed-in customers, `guest_contacts.name` for guests, a non-empty fallback when neither is resolvable), (b) the service name, and (c) the appointment's start time formatted in the tenant's timezone and the recipient's locale.

#### Scenario: guest booking body
- **GIVEN** a guest named "Lina Khoury" books "Haircut" for 2026-06-01 14:00 in tenant `acme`
- **WHEN** the admin push body is composed for an `en` recipient
- **THEN** the body contains "Lina Khoury", "Haircut", and a localized date/time string for 2026-06-01 14:00 in `acme.timezone`

#### Scenario: missing customer name
- **GIVEN** an appointment row with no `user_id` and no `guest_contact_id` (corrupted state)
- **WHEN** the admin push is composed
- **THEN** a non-empty placeholder name is used and the push still fires (admin awareness is more important than the cosmetic placeholder)

### Requirement: `admin_rescheduled` SHALL bypass `(appointment_id, channel, event)` idempotency

Two consecutive `rescheduled` events for the same appointment MUST produce two separate `admin_rescheduled` notifications and two pushes. The dedupe rule that applies to other channels and to customer-side push is intentionally relaxed for the admin reschedule path — every reschedule is independently actionable for the staff.

The dedupe rule continues to apply unchanged to customer-side `rescheduled`, to `admin_booked`, to `admin_cancelled`, and to every other event.

#### Scenario: customer reschedules twice
- **GIVEN** a customer reschedules their appointment from 10:00 → 11:00, then 11:00 → 12:00, within one minute
- **WHEN** both `appointment_events` rows fire the trigger
- **THEN** two `notifications` rows exist with `event = 'admin_rescheduled'`, each with its own `payload.body` reflecting the new time
- **AND** the customer side still has exactly one `(channel='push', event='rescheduled')` row per the existing dedupe rule (only the *second* update sticks because the first was already marked sent; this requirement covers only the admin side)

### Requirement: Email and WhatsApp SHALL NOT fan out for admin events

When `body.event` is one of `admin_booked`, `admin_rescheduled`, or `admin_cancelled`, the dispatcher MUST NOT attempt an email or WhatsApp send and MUST NOT insert `(channel='email')` or `(channel='whatsapp')` rows for those events. Push is the only channel for admin notifications in v1.

#### Scenario: admin event composition
- **GIVEN** the dispatcher is invoked with `event = 'admin_booked'`
- **WHEN** it iterates channels
- **THEN** only the push branch runs
- **AND** no `notifications` row is inserted with `(channel IN ('email','whatsapp'))` for that event

## MODIFIED Requirements

### Requirement: Every notification attempt SHALL be recorded in the `notifications` table

The `send-appointment-notification` Edge Function SHALL persist a `notifications` row for every dispatched attempt with `(channel, event, status, provider_id, error, sent_at)`, and a provider failure MUST be recorded as `status = 'failed'` without re-throwing. **For the push channel, a single `notifications` row covers the full fan-out across active devices and across admin recipients**; per-device delivery results are recorded in `payload.deliveries[]`. A row MUST NOT be inserted when the recipient set is empty (no device to deliver to is not a delivery failure).

#### Scenario: successful send
- **GIVEN** a booking is created and the email dispatcher succeeds
- **WHEN** `send-appointment-notification` runs
- **THEN** a `notifications` row exists with `channel = 'email', event = 'booked', status = 'sent', provider_id` set
- **AND** `sent_at` is non-null

#### Scenario: failed send
- **GIVEN** the email provider returns an error
- **WHEN** the dispatcher captures the failure
- **THEN** the row is updated to `status = 'failed'` with `error` populated
- **AND** the function does not re-throw (other channels still attempt)

#### Scenario: push fan-out aggregated into one row
- **GIVEN** a customer with three active `push_tokens` rows
- **WHEN** the dispatcher fans out a `booked` notification
- **THEN** exactly one `notifications` row is written with `channel='push', event='booked'`
- **AND** `payload.deliveries` is a JSON array with three entries, one per token, each carrying `{ token_id, status, provider_id? | error? }`
- **AND** the row's `status` is `sent` if at least one delivery succeeded, otherwise `failed`

#### Scenario: no recipients, no row
- **GIVEN** an admin event whose tenant has no staff with an active token
- **WHEN** the dispatcher resolves recipients
- **THEN** no `notifications` row is inserted (absence of a device is not a delivery failure)

### Requirement: Recipient locale SHALL drive message language

Notification composition SHALL resolve the locale per recipient — `profiles.locale` for authenticated users (including each admin in an admin fan-out), `guest_contacts.locale` for guest customers, falling back to `tenants.default_locale`; subject, body, WhatsApp template params, and `.ics` SUMMARY MUST all render in that resolved locale.

For push fan-out targeting multiple recipients (admin events), the resolution runs **per recipient** inside the fan-out loop — two recipients of the same notification with different `profiles.locale` receive different body strings in the same notification row's `payload.deliveries`.

#### Scenario: signed-in customer with `profiles.locale = 'ar'`
- **WHEN** a notification is composed
- **THEN** the email subject, body, WhatsApp template params, and push body use the Arabic locale
- **AND** any `.ics` attachment uses Arabic for `SUMMARY` and localized day/month names

#### Scenario: guest with `guest_contacts.locale = 'en'`
- **WHEN** a guest booking generates a notification
- **THEN** the message uses English regardless of `tenants.default_locale`

#### Scenario: fallback to tenant default
- **GIVEN** a guest with no locale set
- **WHEN** a notification is composed
- **THEN** the locale is `tenants.default_locale`

#### Scenario: mixed-locale admin fan-out
- **GIVEN** an admin event whose recipient set includes one admin with `profiles.locale = 'ar'` and one with `'en'`
- **WHEN** the push fans out
- **THEN** each delivery's body is composed in its own recipient's locale
- **AND** both deliveries land in the same `notifications` row's `payload.deliveries`
