## ADDED Requirements

### Requirement: Admin SHALL expose a "New appointment" action from Today and Upcoming

The admin Today (`app/admin/(tabs)/index.tsx`) and Upcoming (`app/admin/(tabs)/upcoming.tsx`) screens SHALL each render a Floating Action Button labelled with `t('admin.newAppointment.fab')` that routes to `/(admin)/appointment/new`. The FAB MUST be visible only when the caller's role passes `isStaffRole`; non-staff visitors MUST NOT see the entry point.

#### Scenario: staff sees the FAB on Today
- **GIVEN** a signed-in owner / admin / staff on the Today tab
- **WHEN** the screen finishes loading
- **THEN** the "New appointment" FAB is rendered in the bottom-end corner

#### Scenario: staff taps the FAB
- **WHEN** the staff member taps the FAB
- **THEN** the app navigates to `/(admin)/appointment/new`

#### Scenario: non-staff never sees the FAB
- **GIVEN** a customer role somehow lands on `/admin/(tabs)/index` (e.g. via a stale deep link)
- **WHEN** the screen renders
- **THEN** the FAB is not rendered (the layout's redirect to `/` still applies in parallel)

### Requirement: The new-appointment screen SHALL create an appointment via `book_appointment_as_staff`

The screen at `app/admin/appointment/new.tsx` SHALL collect a service (from the tenant's active services), a start datetime (using `@react-native-community/datetimepicker`), and a guest contact (name, email, phone, notes), then submit to `book_appointment_as_staff` and route to `/(admin)/appointment/[id]` on success. On `slot_taken` the screen MUST surface a toast and keep the form filled so the operator can adjust the time without retyping.

#### Scenario: happy path
- **GIVEN** a staff member filling the form with a valid service, time, and contact
- **WHEN** they submit
- **THEN** `book_appointment_as_staff` is called with the captured values
- **AND** on success the screen replaces the route with `/(admin)/appointment/[id]`

#### Scenario: outside-hours warning
- **GIVEN** the selected start time falls outside the service's published availability
- **WHEN** the time picker resolves
- **THEN** an inline advisory ("Outside this service's open hours") is shown above the submit button
- **AND** the submit button remains enabled (no block)

#### Scenario: slot-taken recovery
- **WHEN** the submission returns `slot_taken`
- **THEN** a toast appears with `t('admin.newAppointment.slotTakenToast')`
- **AND** the form retains all entered values so the staff member can pick a different time

### Requirement: The contact form SHALL autocomplete existing tenant guest contacts

When the staff member types in the email field, the screen SHALL query the tenant's `guest_contacts` (RLS already restricts to in-tenant rows for staff) using an `ILIKE` match on email with `LIMIT 5`, and SHALL prefill name + phone on selection. The dropdown MUST debounce input to avoid one query per keystroke.

#### Scenario: typing surfaces matches
- **GIVEN** `guest_contacts` contains `lina@example.com` for the current tenant
- **WHEN** the staff member types `lina` in the email input
- **THEN** within ~300ms a dropdown shows the matching contact with the rest of its name + phone

#### Scenario: picking a match prefills the form
- **WHEN** the staff member taps a result
- **THEN** the email, name, and phone inputs are populated from that `guest_contacts` row
- **AND** the dropdown closes

#### Scenario: no matches shows nothing
- **WHEN** the typed substring matches no `guest_contacts` row
- **THEN** no dropdown is rendered (the staff member proceeds with a fresh contact)
