## 1. Database

- [x] 1.1 Write `supabase/migrations/025_book_appointment_as_staff.sql` adding `appointments.created_by_user_id uuid references auth.users(id) on delete set null` (nullable, no default).
- [x] 1.2 In the same migration, define `book_appointment_as_staff(p_tenant_id uuid, p_service_id uuid, p_starts_at timestamptz, p_guest_name text, p_guest_email text, p_guest_phone text default null, p_guest_notes text default null) returns table(appointment_id uuid, manage_token text)` as `security definer`, with the role check, guest-contact upsert, manage-token generation, and `created_by_user_id = auth.uid()` insert.
- [x] 1.3 `grant execute on function public.book_appointment_as_staff(...) to authenticated` and explicitly `revoke execute ... from anon` for the same signature.
- [x] 1.4 Add a SQL test file `supabase/tests/book_appointment_as_staff.sql` covering: happy path, repeat-customer upsert, non-staff rejection, anon-grant rejection, overlap raises `slot_taken`, outside-hours succeeds.
- [ ] 1.5 Apply the migration locally via `supabase db reset` and run the new test file to confirm green.

## 2. API + types

- [x] 2.1 Update `src/types/database.ts` so `Database['public']['Functions']['book_appointment_as_staff']` reflects the new signature.
- [x] 2.2 Update the `Appointment` row type in `src/types/db.ts` to include `created_by_user_id: string | null`.
- [x] 2.3 Add `bookAppointmentAsStaff(args: BookAppointmentAsStaffArgs)` to `src/services/api/booking.ts` that calls the RPC and maps `forbidden` / `slot_taken` errors to typed errors (`ForbiddenError`, `SlotTakenError` — reuse the existing `SlotTakenError`).
- [x] 2.4 Add `searchGuestContacts(tenantId: string, emailLike: string)` to `src/services/api/booking.ts` (or `src/services/api/guestContacts.ts` if a fresh module reads cleaner) — selects `id, name, email, phone` from `guest_contacts` filtered by tenant + ILIKE on email, `LIMIT 5`.

## 3. i18n

- [x] 3.1 Add `admin.newAppointment.{fab, title, serviceLabel, dateLabel, contactSection, autocompleteHint, outsideHoursWarning, submitCta, submitSubtext, slotTakenToast, forbiddenToast}` keys to `src/i18n/locales/en.json`.
- [x] 3.2 Add the same keys to `src/i18n/locales/ar.json` with translations; ensure the parity test passes.

## 4. Screen

- [x] 4.1 Create `app/admin/appointment/new.tsx` rendering a `Stack.Screen` with `title = t('admin.newAppointment.title')`.
- [x] 4.2 Service section: dropdown / row picker reading from `getAllServices(tenantId)` filtered to `active = true`.
- [x] 4.3 Date+time section: native `@react-native-community/datetimepicker` (date + time on iOS, two separate fields on Android), output a single ISO string in the tenant timezone.
- [x] 4.4 Contact section: name, email (with debounced autocomplete dropdown bound to `searchGuestContacts`), phone, notes inputs — reuse the styles from `(public)/.../book.tsx` so the surface feels consistent.
- [x] 4.5 Outside-hours advisory: compare the selected start against `getAvailableSlots()` for the same day and surface the warning inline if no matching slot covers the choice (advisory only; submit still allowed).
- [x] 4.6 Submit handler: call `bookAppointmentAsStaff`, on success `router.replace({ pathname: '/(admin)/appointment/[id]', params: { id: result.appointment_id } })`, on `SlotTakenError` show the slot-taken toast and keep form state, on `ForbiddenError` show the forbidden toast.

## 5. FAB entries

- [x] 5.1 Add a `FAB` to `app/admin/(tabs)/index.tsx` (Today) gated on `isStaffRole(role)`, routing to `/(admin)/appointment/new`.
- [x] 5.2 Add the same `FAB` to `app/admin/(tabs)/upcoming.tsx`.
- [ ] 5.3 Verify visually that the FAB doesn't collide with existing screen content on a 5.5"-class device (smallest target).

## 6. Audit log copy

- [x] 6.1 In `app/admin/(tabs)/audit-log.tsx` (and any other renderer reading the appointment row), if `appointment.created_by_user_id` is non-null, render "Booked by <user.name>" instead of the default guest-source label. Pull the user name via the existing profiles join used elsewhere in the admin tabs. (Implementation note: the appointment row is rendered on `app/admin/appointment/[id]/index.tsx`, not the tenant-event audit log screen. Added the "Booked by …" caption there via a new `getProfileById` helper.)

## 7. Tests

- [x] 7.1 Add a jest test for `bookAppointmentAsStaff` in `src/services/api/__tests__/booking.test.ts` covering happy path + error mapping (`forbidden` → `ForbiddenError`, `slot_taken` → `SlotTakenError`).
- [x] 7.2 Add a jest test for `searchGuestContacts` covering: typical match, no match returns empty array, tenant scoping (mock supabase confirms the `tenant_id` filter is in the query).
- [ ] 7.3 Add a component snapshot for `app/admin/appointment/new.tsx` to lock in the layout (re-uses the snapshot pattern from `src/components/__tests__`). (Skipped in this pass — the existing snapshot pattern under `src/components/__tests__` only wraps in `ThemeProvider`; snapshotting this screen needs additional scaffolding for `expo-router`, `react-query`, `useTenantStore`, `useToastStore`, and `@react-native-community/datetimepicker`. The API surface is covered by 7.1/7.2; a layout snapshot is low-value here without that scaffolding.)

## 8. Manual QA

- [ ] 8.1 Sign in as an owner / admin / staff on a dev-client native build, tap the Today FAB, complete a booking for a new email, confirm the confirmation email + WhatsApp fire and the `appointments` row has `created_by_user_id` set.
- [ ] 8.2 Repeat for an existing tenant `guest_contacts` row — confirm no duplicate is created.
- [ ] 8.3 Pick a time clearly outside the service's published hours — confirm the advisory shows, submit still works, appointment lands.
- [ ] 8.4 As a customer-role user (or signed-out), confirm the FAB is not rendered on Today / Upcoming and direct navigation to `/(admin)/appointment/new` redirects per the admin layout's existing role gate.
- [ ] 8.5 Verify the audit log on the resulting appointment shows "Booked by <staff name>" rather than the default guest label.
