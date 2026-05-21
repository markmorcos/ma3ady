-- ============================================================================
-- 024_book_appointment_notes.sql
-- ============================================================================
-- The guest booking screen has always rendered a notes textarea, but the
-- `book_appointment` RPC didn't accept a notes argument and the entered text
-- was silently dropped. The `appointments.notes` column has existed since
-- 005_appointments.sql; this migration just plumbs it through the RPC.

drop function if exists public.book_appointment(text, uuid, timestamptz, text, text, text);

create or replace function public.book_appointment(
  p_tenant_slug text,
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
  v_tenant     public.tenants;
  v_service    public.services;
  v_ends_at    timestamptz;
  v_guest_id   uuid;
  v_token      text;
  v_token_hash text;
  v_appt_id    uuid;
  v_slot_ok    boolean;
  v_notes      text;
begin
  select * into v_tenant from public.tenants where slug = p_tenant_slug;
  if not found then
    raise exception 'tenant_not_found' using errcode = 'P0002';
  end if;

  select * into v_service
  from public.services
  where id = p_service_id and tenant_id = v_tenant.id and active = true;
  if not found then
    raise exception 'service_not_found' using errcode = 'P0002';
  end if;

  v_ends_at := p_starts_at + make_interval(mins => v_service.duration_minutes);

  select exists (
    select 1
    from public.compute_available_slots(
      p_tenant_slug, p_service_id,
      p_starts_at - interval '1 minute',
      v_ends_at + interval '1 minute'
    ) s
    where s.starts_at = p_starts_at and s.ends_at = v_ends_at
  ) into v_slot_ok;

  if not v_slot_ok then
    raise exception 'slot_unavailable' using errcode = '23514';
  end if;

  insert into public.guest_contacts (tenant_id, name, email, phone)
  values (v_tenant.id, p_guest_name, p_guest_email, p_guest_phone)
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
      starts_at, ends_at, status, manage_token_hash, notes
    )
    values (
      v_tenant.id, p_service_id, v_guest_id,
      p_starts_at, v_ends_at, 'pending', v_token_hash, v_notes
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

grant execute on function public.book_appointment(text, uuid, timestamptz, text, text, text, text)
  to anon, authenticated;
