## Context

The public booking flow has been the only way to create an appointment since launch. It runs through `book_appointment(...)` (migration 005, recently extended in migration 024 to carry notes), is `SECURITY DEFINER`, granted to `anon, authenticated`, and validates the requested slot against `compute_available_slots()` before inserting. That validation is intentional for the public surface — it prevents a guest from racing past hours or service caps — but it makes the same RPC unusable for the back-office case where staff legitimately need to book outside published hours (a walk-in at closing time, an emergency squeeze-in, a back-to-back override the dispatcher already cleared with the customer).

Today the operator workaround is to open the public link in a private window and book as a guest. That breaks the moment the slot isn't on the available list, scatters new `guest_contacts` rows for repeat customers, and gives the audit log no way to distinguish "customer self-booked" from "Lina at reception booked this".

Staff role detection (`isStaffRole`) already gates `/admin` access via `app/admin/_layout.tsx` and was deduplicated in commit bd27643; reusing it here is straightforward. The existing notification dispatch fires on appointment insert (no path-specific branching), so confirmation email + WhatsApp comes for free as long as we insert through the same table.

## Goals / Non-Goals

**Goals:**
- Let staff create an appointment for any service in their tenant, in 3 taps from the admin tabs.
- Allow staff to book outside the published-availability window when they explicitly choose to (e.g., a squeezed-in 8:45pm appointment past closing).
- Preserve identity hygiene: a repeat customer's contact info lands on their existing `guest_contacts` row rather than spawning duplicates.
- Distinguish staff-created from customer-self-created appointments in the audit log.
- Re-use the existing booking-confirmation pipeline so the customer still gets the email / WhatsApp / manage-link they would have had.

**Non-Goals:**
- Editing the public `book_appointment` RPC. It stays exactly as it is.
- A staff-only "schedule manager" surface that batch-creates many appointments. Single-record only.
- Recurring or series bookings. Out of scope.
- Booking on behalf of an *authenticated* customer (user_id) — first iteration is guest-contact only, matching the public flow.
- Web Push or web-specific UI variations. Native and web share the same React Native screen.

## Decisions

### 1. New RPC `book_appointment_as_staff`, not a flag on the existing RPC

A new `SECURITY DEFINER` function granted to `authenticated` only. Internally it:
- Resolves the tenant by `id` (not slug — staff already have the id from their membership).
- Asserts `auth.uid()` has a row in `tenant_members` with `role IN ('owner', 'admin', 'staff')` for the target tenant. Without that, raise `forbidden`.
- Skips the `compute_available_slots()` membership check. Slot validity is the operator's call.
- Still relies on the existing `appointments_no_overlap` EXCLUDE constraint to prevent double-booking. A staff-attempted overlap returns `slot_taken`, same as the public path.
- Upserts `guest_contacts` exactly the same way the public RPC does (unique on `(tenant_id, email)`), so a repeat customer collapses into their existing row.
- Generates the manage token the same way and returns `(appointment_id, manage_token)`.
- Sets `appointments.created_by_user_id = auth.uid()`.

**Why a separate RPC and not a flag on `book_appointment`?**
- The grants differ: `book_appointment` is granted to `anon` (the public surface needs it), and we explicitly do *not* want `anon` to be able to override availability checks. Forking the function keeps the grant surface unambiguous.
- The signature differs: public takes `p_tenant_slug` (because guests don't know the id), staff take `p_tenant_id` (because they're in-app and have it).
- Splitting also keeps the failure modes legible — `book_appointment` raises `slot_unavailable` when availability fails, `book_appointment_as_staff` never does because it never runs that check.

**Alternative considered:** a `p_skip_availability_check boolean` on the existing RPC, gated by a role check inside the function body. Rejected because it requires `anon` to retain execute on the function with that parameter, and a future bug-class where `anon` somehow passes `true` would silently break the public availability gate. Easier to never give `anon` that path at all.

### 2. New column `appointments.created_by_user_id`, nullable

Nullable because every appointment created before this change (and every public-flow appointment after) is `null`. Foreign key to `auth.users(id) on delete set null`. The audit log row already records the actor for status transitions; this column gives us the same signal for creation.

**Alternative considered:** a `created_via text check (created_via in ('public', 'staff'))` discriminator. Rejected because it loses the actor identity ("which staff member") and would force a second column anyway.

### 3. UI: new screen at `app/admin/appointment/new.tsx`, FAB entries on Today + Upcoming

The flow is service → date+time → contact → confirm. Each step is a section in the same screen (no multi-screen wizard), because four fields is small enough that a stacked form reads better than separate routes. Re-use `BookingSummary` (already used by the public confirm screen) for the read-only summary header once a service is picked.

**Guest contact autocomplete:** when the staff member starts typing in the email field, query `guest_contacts` filtered by tenant + ILIKE on `email` (with `LIMIT 5`). On select, prefill name + phone. This is `SECURITY DEFINER` only if we want anon to also hit it; for the staff screen the RLS on `guest_contacts` already lets staff read in-tenant rows, so a plain `from('guest_contacts').select()` works without a new RPC.

**Slot picker:** start with a plain date+time picker (`@react-native-community/datetimepicker`, already a dep). Staff don't need the customer slot grid — they're picking a wall-clock time, often one the customer just told them on the phone. Add an "advisory" badge that warns when the chosen time falls outside the published availability ("Outside this service's open hours — book anyway?") but doesn't block. This puts the override semantics in the UI rather than two RPCs.

### 4. Notifications re-use the existing dispatcher

The current setup fires the booking-confirmation email + WhatsApp on appointment insert via the notifications-dispatch path (migration 019). No code change needed — the new RPC inserts into the same table.

**Risk to flag:** the customer gets a confirmation message they didn't directly initiate. That's expected behaviour but worth surfacing in the staff-side copy ("The customer will receive a confirmation email and WhatsApp message"). Added as a one-line subtext under the submit button.

### 5. i18n: `admin.newAppointment.*` namespace in both locales

All new strings under a single sub-tree so the en/ar parity test (already in the repo) catches a missing key on the first PR run. RTL just works — the screen uses the same layout primitives as the rest of `/admin`.

## Risks / Trade-offs

- **Overbooking abuse** → staff can now schedule infinite overlapping appointments — wait, no, the EXCLUDE constraint still applies, so genuine overlaps fail at insert. The only "override" is the availability window (open hours / caps), not the no-overlap rule. Worth saying out loud in the design so it's not re-litigated later.
- **Customer surprise from auto-fired confirmation** → mitigated by the submit-button subtext warning staff that the confirmation message fires immediately. A future "draft / send later" toggle is out of scope.
- **`created_by_user_id` ⊻ existing `user_id` confusion** → these answer different questions. `user_id` is the customer (when authenticated); `created_by_user_id` is the staff actor. A short comment in the migration spells that out.
- **Guest contact autocomplete leakage** → the RLS policy on `guest_contacts` already restricts reads to in-tenant staff. No new exposure surface.
- **No web-specific UI** → web users get the same screen via react-native-web. Acceptable trade — staff dashboard is mobile-first by spec.

## Migration Plan

1. Apply migration `025_book_appointment_as_staff.sql` (adds `appointments.created_by_user_id` + the new RPC + grant).
2. Deploy the app build that includes the new screen. The migration is forward-compatible: old app versions never call the new RPC, and the new column is nullable.
3. Roll back is `drop function ... if exists` + `alter table appointments drop column created_by_user_id`. No data loss because the column is purely additive metadata.

## Open Questions

- Should staff be able to book on behalf of an authenticated customer (`user_id` instead of `guest_contact_id`)? Iteration 2 candidate. For v1, guest-contact only matches the existing public flow and avoids a `user_id` autocomplete dropdown that overlaps the contact autocomplete.
- Do we want a "book without sending confirmation" toggle? Customer-on-the-phone case is "they already know, don't email them". Probably yes in iteration 2; out of scope here.
