## ADDED Requirements

### Requirement: Staff SHALL be able to create appointments via `book_appointment_as_staff`

The `book_appointment_as_staff(p_tenant_id uuid, p_service_id uuid, p_starts_at timestamptz, p_guest_name text, p_guest_email text, p_guest_phone text, p_guest_notes text)` RPC SHALL exist as `SECURITY DEFINER`, granted only to `authenticated`, and MUST insert a row in `appointments` after verifying the caller is an in-tenant member with `role IN ('owner', 'admin', 'staff')`. The function MUST upsert into `guest_contacts` using the same `(tenant_id, email)` conflict target as `book_appointment`, MUST set `appointments.created_by_user_id = auth.uid()`, MUST generate a manage token the same way as the public RPC, and MUST return `(appointment_id, manage_token)`.

#### Scenario: staff member books a walk-in
- **GIVEN** a signed-in staff member of tenant `acme`
- **WHEN** they call `book_appointment_as_staff` with `acme`'s id, a valid service, a 09:00 start, and a new email
- **THEN** a new row appears in `appointments` with `created_by_user_id = staff.id` and the manage token is returned
- **AND** a new `guest_contacts` row is created with that email

#### Scenario: staff member books a repeat customer
- **GIVEN** a `guest_contacts` row already exists for `(tenant_id, lina@example.com)`
- **WHEN** a staff member books that same email
- **THEN** no duplicate `guest_contacts` row is created
- **AND** the appointment links to the existing guest contact id

#### Scenario: non-staff caller is rejected
- **GIVEN** a signed-in user who is a `customer` (or has no membership) in the target tenant
- **WHEN** they invoke `book_appointment_as_staff`
- **THEN** the function raises `forbidden`
- **AND** no row is inserted

#### Scenario: anonymous caller has no execute grant
- **GIVEN** an anonymous (anon role) Supabase client
- **WHEN** it attempts to call `book_appointment_as_staff`
- **THEN** PostgREST returns a permission-denied error before the function body runs

### Requirement: Staff bookings SHALL bypass the published-availability check

`book_appointment_as_staff` MUST NOT consult `compute_available_slots()`; it MUST allow inserts outside published hours, around service caps, and past blocked exceptions, so staff can record walk-ins and over-cap squeezes. The `appointments_no_overlap` EXCLUDE constraint remains in force, so a genuine overlap with another non-cancelled appointment SHALL still fail with `slot_taken`.

#### Scenario: book after closing hours
- **GIVEN** the service's published hours end at 18:00 and there are no availability rules covering 20:00
- **WHEN** a staff member books a 20:00 appointment
- **THEN** the insert succeeds (`book_appointment` would have raised `slot_unavailable` for the same input)

#### Scenario: overlap with an existing appointment still fails
- **GIVEN** an appointment exists from 10:00 to 10:30 with status `pending`
- **WHEN** a staff member calls `book_appointment_as_staff` for the same service from 10:15 to 10:45
- **THEN** the EXCLUDE constraint raises and the function returns `slot_taken`

### Requirement: Appointments SHALL record their creating user when staff-created

The `appointments` table SHALL carry a nullable `created_by_user_id uuid references auth.users(id) on delete set null` column. The public `book_appointment` RPC MUST leave it `null`; `book_appointment_as_staff` MUST set it to `auth.uid()`. This column is the single source of truth for distinguishing customer-self-service from staff-recorded bookings.

#### Scenario: public booking leaves the column null
- **WHEN** a guest books via the public RPC
- **THEN** the inserted appointment has `created_by_user_id IS NULL`

#### Scenario: staff booking sets the column
- **WHEN** a staff member books via `book_appointment_as_staff`
- **THEN** the inserted appointment has `created_by_user_id = staff.id`

#### Scenario: deleted staff user clears the reference
- **GIVEN** an appointment with `created_by_user_id = staff.id`
- **WHEN** the `auth.users` row for `staff.id` is deleted
- **THEN** the appointment row remains, with `created_by_user_id` set to `null` (on delete set null)
