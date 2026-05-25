## Why

Staff (owner / admin / staff) currently have no way to create an appointment from inside the app — every booking has to come through the public `/(public)/t/[tenantSlug]` flow. In practice that's where most bookings originate: a customer calls, walks in, or asks on WhatsApp, and the staff member needs to record the appointment without making the customer self-book. Today the workaround is to open a private window, navigate to the public link, and impersonate — which fails the moment overcapacity / off-hours / repeat-customer convenience matters.

## What Changes

- Add an admin-side "new appointment" screen reachable from the admin Today and Upcoming tabs.
- Add a `book_appointment_as_staff` SECURITY DEFINER RPC that lets staff insert an appointment for any in-tenant service, skipping the public availability check so staff can overbook or book outside open hours.
- Stamp every staff-created appointment with `created_by_user_id` so the audit log can distinguish customer self-service from admin-recorded bookings.
- Surface existing guest contacts as an autocomplete in the contact form so a repeat customer doesn't get a duplicate `guest_contacts` row.
- Emit the same booking-confirmation notifications (email + WhatsApp) as a public booking. The existing dispatcher fires on appointment insert, so this is free.

No public-booking surface changes; the existing `book_appointment` RPC and its grants stay as they are.

## Capabilities

### New Capabilities
<!-- none — this change extends existing capabilities -->

### Modified Capabilities
- `appointments`: adds a staff-create RPC and a `created_by_user_id` column to distinguish admin-recorded from customer-self bookings.
- `admin`: adds the new-appointment screen and the FAB entries that launch it.

## Impact

- **Database**: new migration adds `appointments.created_by_user_id` (nullable, fk to `auth.users`) and `book_appointment_as_staff(...)` RPC. No change to `book_appointment` or to existing rows.
- **App code**:
  - New screen `app/admin/appointment/new.tsx`.
  - FAB entries on `app/admin/(tabs)/index.tsx` and `app/admin/(tabs)/upcoming.tsx`.
  - New API call `bookAppointmentAsStaff` in `src/services/api/booking.ts`.
  - i18n keys under `admin.newAppointment.*` in `en.json` + `ar.json`.
- **Notifications**: no code change; the existing trigger picks up the new row.
- **Audit log**: minor copy change so admin-created bookings read "Booked by <staff name>" instead of the default guest source.
- **No breaking changes** for guests, customers, or the public booking RPC.
