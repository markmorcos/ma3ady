-- ============================================================================
-- 025_book_appointment_as_staff.sql
-- ============================================================================
-- Adds a staff-side booking RPC so owners / admins / staff can record
-- walk-ins, phone bookings, and over-cap squeezes without going through the
-- public availability gate. See openspec/changes/admin-book-on-behalf/.
--
-- `appointments.created_by_user_id` answers a different question than
-- `appointments.user_id`:
--   - `user_id`              = the customer the appointment is for (only set
--                              once a guest claims their booking).
--   - `created_by_user_id`   = the staff actor who recorded the booking;
--                              null for public/guest self-service bookings.

alter table public.appointments
  add column created_by_user_id uuid references auth.users(id) on delete set null;

create index appointments_created_by_user_idx
  on public.appointments(created_by_user_id);

-- ============================================================================
-- book_appointment_as_staff
-- ============================================================================
--
-- Mirrors book_appointment for the inputs that matter (service, time, contact)
-- but skips compute_available_slots() — staff explicitly override the open-
-- hours / cap windows when they need to. The appointments_no_overlap EXCLUDE
-- constraint is still in force, so genuine double-bookings still fail with
-- slot_taken.

create or replace function public.book_appointment_as_staff(
  p_tenant_id uuid,
  p_service_id uuid,
  p_starts_at timestamptz,
  p_guest_name text,
  p_guest_email text,
  p_guest_phone text default null,
  p_guest_notes text default null
) returns table (
  appointment_id uuid,
  manage_token text
)
language plpgsql
volatile
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_service    public.services;
  v_role       public.tenant_role;
  v_ends_at    timestamptz;
  v_guest_id   uuid;
  v_token      text;
  v_token_hash text;
  v_appt_id    uuid;
  v_notes      text;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_role := public.current_user_role_in(p_tenant_id);
  if v_role is null or v_role not in ('owner', 'admin', 'staff') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_service
  from public.services
  where id = p_service_id and tenant_id = p_tenant_id and active = true;
  if not found then
    raise exception 'service_not_found' using errcode = 'P0002';
  end if;

  v_ends_at := p_starts_at + make_interval(mins => v_service.duration_minutes);

  -- Upsert guest contact — same conflict target as the public RPC so a repeat
  -- customer collapses into their existing row instead of spawning duplicates.
  insert into public.guest_contacts (tenant_id, name, email, phone)
  values (p_tenant_id, p_guest_name, p_guest_email, p_guest_phone)
  on conflict (tenant_id, email) do update
    set name = excluded.name,
        phone = excluded.phone,
        updated_at = now()
  returning id into v_guest_id;

  v_token := translate(encode(gen_random_bytes(32), 'base64'), '+/=', '-_');
  v_token_hash := encode(digest(v_token, 'sha256'), 'hex');

  v_notes := nullif(btrim(p_guest_notes), '');

  begin
    insert into public.appointments (
      tenant_id, service_id, guest_contact_id,
      starts_at, ends_at, status, manage_token_hash, notes,
      created_by_user_id
    )
    values (
      p_tenant_id, p_service_id, v_guest_id,
      p_starts_at, v_ends_at, 'pending', v_token_hash, v_notes,
      auth.uid()
    )
    returning id into v_appt_id;
  exception when exclusion_violation then
    raise exception 'slot_taken' using errcode = '23P01';
  end;

  appointment_id := v_appt_id;
  manage_token := v_token;
  return next;
end;
$$;

revoke execute on function public.book_appointment_as_staff(uuid, uuid, timestamptz, text, text, text, text)
  from public, anon;
grant execute on function public.book_appointment_as_staff(uuid, uuid, timestamptz, text, text, text, text)
  to authenticated;
