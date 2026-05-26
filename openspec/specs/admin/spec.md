# admin Specification

## Purpose
TBD - created by archiving change implement-admin-mobile-dashboard. Update Purpose after archive.
## Requirements
### Requirement: App mode SHALL be determined by current tenant role

The boot router SHALL inspect the active membership's `role` and route users with `owner`/`admin`/`staff` to `(admin)/(tabs)`, while users whose only memberships are `customer` (or none) MUST land on `(app)/(tabs)`.

#### Scenario: staff signs in
- **GIVEN** a signed-in user with `currentRole in ('owner', 'admin', 'staff')` for the active tenant
- **WHEN** the app boots
- **THEN** the user is routed to `(admin)/(tabs)` and sees admin tabs

#### Scenario: customer signs in
- **GIVEN** a signed-in user whose only memberships are `customer` (or none)
- **WHEN** the app boots
- **THEN** the user is routed to `(app)/(tabs)` (customer home)
- **AND** admin tabs are not accessible from the navigation

### Requirement: The Today screen SHALL show today's appointments and quick stats

The admin Today screen SHALL render today's appointments in chronological order using the tenant TZ via `useDisplayTimezone` and MUST show stat cards for today's count, this week's confirmed count, and 30-day no-show rate.

#### Scenario: rendering
- **GIVEN** a staff member of `acme` opens Today
- **WHEN** the screen mounts
- **THEN** today's appointments (in tenant timezone) are listed in chronological order
- **AND** stats cards show counts: today's appointments, this week's confirmed, no-show rate (last 30 days)

#### Scenario: empty day
- **GIVEN** no appointments scheduled today
- **WHEN** Today renders
- **THEN** an empty state shows "No appointments today" with a CTA to view upcoming days

### Requirement: Status changes SHALL go through the Edge Function with role check

Appointment status updates from admin surfaces SHALL invoke the `update-appointment-status` Edge Function rather than direct UPDATE, and the function MUST verify membership in the appointment's tenant before mutating, returning HTTP 403 on mismatch.

#### Scenario: staff marks complete
- **GIVEN** a staff member of `acme` viewing an appointment in `confirmed` status
- **WHEN** they tap "Mark complete"
- **THEN** `update-appointment-status` is invoked with `{ status: 'completed' }`
- **AND** the function verifies role and updates the row
- **AND** an `appointment_events` row of type `status_changed` is written

#### Scenario: cross-tenant attempt
- **GIVEN** a user who is staff of tenant X but not Y
- **WHEN** they (somehow) call the function with an appointment id from Y
- **THEN** the function returns HTTP 403
- **AND** no row is updated

### Requirement: Services SHALL be editable inline by owners and admins

Service edits (toggling `active`, changing duration/buffers/policies) SHALL be allowed for `owner` and `admin` roles only; `staff` MUST see read-only controls on the same screen.

#### Scenario: toggle active
- **GIVEN** an admin viewing the services tab
- **WHEN** they toggle a service's active switch
- **THEN** the row updates `services.active`
- **AND** the change is reflected on the public booking flow within the next refetch (TanStack Query stale time)

#### Scenario: staff cannot edit
- **GIVEN** a `staff` role viewing services
- **WHEN** they tap the active toggle
- **THEN** the toggle is disabled
- **AND** the same screen for owners/admins shows it enabled

### Requirement: Team management SHALL respect role hierarchy

The `invite-member` Edge Function SHALL allow `admin` to invite or promote members up to `admin`, while only an `owner` MUST be permitted to grant the `owner` role; attempts that exceed the caller's level return `forbidden_role`.

#### Scenario: admin invites staff
- **GIVEN** an admin
- **WHEN** they invite `bob@x.com` with role `staff`
- **THEN** the `invite-member` Edge Function accepts the request

#### Scenario: admin cannot grant owner
- **WHEN** an admin attempts to invite or promote a member to `owner`
- **THEN** the function rejects with `'forbidden_role'`

#### Scenario: owner promotes admin
- **GIVEN** an owner
- **WHEN** they change a `staff` member's role to `admin`
- **THEN** the membership row updates
- **AND** an audit row is written (deferred to compliance change)

### Requirement: Customer home SHALL list tenants the user has booked with

The customer home SHALL query `memberships` joined with `tenants` for the signed-in user and MUST render one card per tenant (with name and `brand_color`) that opens the public booking flow for that slug on tap.

#### Scenario: returning customer
- **GIVEN** a customer with appointments at tenants `acme` and `bravo`
- **WHEN** they open Home
- **THEN** both tenants appear with their brand colors as quick-access cards
- **AND** tapping a card opens the public booking flow for that tenant

### Requirement: The admin Today screen SHALL render a vertical timeline with a "Now" indicator

The admin Today screen SHALL render today's appointments as a vertical timeline with a 2dp vertical rule on the leading edge and a 10dp dot per appointment. The dot whose `starts_at..ends_at` window contains the current time SHALL render as a primary-filled glowing pulse (4dp opacity-30 ring), and its accompanying row SHALL render as a primary-container card with a 2dp primary border and a "Now" chip in place of the status badge.

#### Scenario: the current appointment is highlighted
- **GIVEN** today's schedule contains an appointment whose `starts_at..ends_at` brackets `now()`
- **WHEN** the admin Today screen renders
- **THEN** that appointment's row uses a primary-container background and a 2dp primary border
- **AND** the row's trailing area shows a "Now" chip instead of the status badge

### Requirement: The admin Hours screen SHALL render a weekly heatmap

The admin Hours screen SHALL replace the per-day card list with a 30-row × 7-column heatmap covering Monday → Sunday and 7:00 → 22:00 in 30-minute steps. Cells SHALL paint by state:

- Open (intersects an availability rule) → `primary` fill; the first and last cells of a contiguous band carry `borderTopLeftRadius`/`borderTopRightRadius` and `borderBottomLeftRadius`/`borderBottomRightRadius` of 6dp respectively, so contiguous cells read as one capsule.
- Closed → `surfaceContainerHighest` fill.
- Block exception → `errorContainer` fill with a 45° stripe overlay at 60% `error` opacity.
- Extra hours exception → `successContainer` fill with a 45° stripe overlay at 60% `success` opacity.

A legend SHALL appear below the grid showing each of the four states with a 16dp swatch.

#### Scenario: a Tuesday 09:00–17:00 rule paints a continuous band
- **GIVEN** a tenant with one availability rule on Tuesday 09:00–17:00
- **WHEN** the Hours screen renders
- **THEN** the cells from (Tue, 09:00) through (Tue, 16:30) all paint primary
- **AND** the (Tue, 09:00) cell has a 6dp top border radius and the (Tue, 16:30) cell has a 6dp bottom border radius

### Requirement: The Hours heatmap SHALL support drag-painting a band

The admin SHALL be able to drag across cells within a single day column to paint a new availability band; releasing the gesture SHALL commit the new band by calling `bulkReplaceRulesForDay` with the merged set of bands for that day. A single tap on a cell SHALL toggle that 30-minute slot. A long-press on a band SHALL open the existing exception editor seeded with the band's start and end times.

#### Scenario: dragging from 09:00 to 11:00 commits a 2-hour band
- **GIVEN** an empty Tuesday column
- **WHEN** the admin drags from (Tue, 09:00) to (Tue, 11:00) and releases
- **THEN** `bulkReplaceRulesForDay` is called with `day_of_week = 2` and bands containing `{ start_time: '09:00:00', end_time: '11:30:00' }`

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
