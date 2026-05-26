-- Admin push dispatch tests.
-- Covers (best-effort, given that pg_net executes async and the Edge
-- Function is out-of-band):
--   - notify_appointment_event() source includes actor_user_id in the
--     JSON body it POSTs to the dispatcher
--   - book_appointment (called from anon) produces an appointment_events
--     row with by_user_id IS NULL, so the dispatcher will see actor_user_id
--     as null and treat the booking as guest-originated → admin push fires
--
-- Run via `make test-db`.

\set ON_ERROR_STOP on

\echo '== admin push dispatch =='

-- ----------------------------------------------------------------------------
-- Test: notify_appointment_event includes actor_user_id in its POST body
-- ----------------------------------------------------------------------------

\echo '-- trigger forwards actor_user_id --'

do $$
declare
  v_src text;
begin
  select pg_get_functiondef(p.oid) into v_src
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'notify_appointment_event';

  if v_src is null then
    raise exception 'notify_appointment_event not found';
  end if;
  if position('actor_user_id' in v_src) = 0 then
    raise exception
      'notify_appointment_event no longer forwards actor_user_id — '
      'admin push dispatch will mis-classify staff vs guest actors';
  end if;
  if position('new.by_user_id' in v_src) = 0 then
    raise exception
      'notify_appointment_event no longer reads new.by_user_id — '
      'check that migration 026 is applied';
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- Test: anon book_appointment produces an event with by_user_id IS NULL
--
-- This is what the dispatcher relies on to distinguish "guest originated"
-- from "staff originated" without a separate signal: when by_user_id is
-- null OR is not a staff member of the appointment's tenant, fire admin
-- push.
-- ----------------------------------------------------------------------------

\echo '-- anon booking has null by_user_id --'

-- Pre-test cleanup
delete from public.appointment_events where appointment_id in (
  select id from public.appointments where tenant_id = 'aaaaaaa3-0000-0000-0000-000000000001'
);
delete from public.appointments where tenant_id = 'aaaaaaa3-0000-0000-0000-000000000001';
delete from public.guest_contacts where tenant_id = 'aaaaaaa3-0000-0000-0000-000000000001';
delete from public.availability_rules where tenant_id = 'aaaaaaa3-0000-0000-0000-000000000001';
delete from public.services where tenant_id = 'aaaaaaa3-0000-0000-0000-000000000001';
delete from public.memberships where tenant_id = 'aaaaaaa3-0000-0000-0000-000000000001';
delete from public.tenants where id = 'aaaaaaa3-0000-0000-0000-000000000001';

insert into public.tenants (id, slug, name, timezone, default_locale) values
  ('aaaaaaa3-0000-0000-0000-000000000001', 'apt-x', 'APT X', 'UTC', 'en');

insert into public.services (
  id, tenant_id, name, duration_minutes, min_notice_min, max_advance_days, active
) values (
  'aaaaaaa3-aaaa-0000-0000-000000000001',
  'aaaaaaa3-0000-0000-0000-000000000001',
  'X-Svc', 30, 0, 3650, true
);

-- Always-on availability so book_appointment finds a valid slot regardless
-- of when the test runs.
insert into public.availability_rules (
  id, tenant_id, service_id, day_of_week, start_time, end_time
)
select gen_random_uuid(),
       'aaaaaaa3-0000-0000-0000-000000000001',
       'aaaaaaa3-aaaa-0000-0000-000000000001',
       d, '00:00:00'::time, '23:59:00'::time
from generate_series(0, 6) d;

-- Disable the dispatcher trigger for the duration of the test — pg_net's
-- async http_post would otherwise queue a real network call from the test
-- backend, which we don't want.
alter table public.appointment_events disable trigger notify_on_appointment_event;

begin;
set local role anon;

select public.book_appointment(
  p_tenant_slug   := 'apt-x',
  p_service_id    := 'aaaaaaa3-aaaa-0000-0000-000000000001',
  p_starts_at     := now() + interval '2 hours',
  p_guest_name    := 'Guest APT',
  p_guest_email   := 'apt-guest@example.com',
  p_guest_phone   := null,
  p_guest_notes   := null
);

reset role;

do $$
declare
  v_by uuid;
  v_count int;
begin
  select count(*), max(by_user_id) into v_count, v_by
  from public.appointment_events e
  join public.appointments a on a.id = e.appointment_id
  where a.tenant_id = 'aaaaaaa3-0000-0000-0000-000000000001'
    and e.event_type = 'created';

  if v_count <> 1 then
    raise exception 'expected exactly 1 created event, got %', v_count;
  end if;
  if v_by is not null then
    raise exception
      'anon book_appointment produced by_user_id = % (expected null) — '
      'admin push would mis-attribute the action', v_by;
  end if;
end;
$$;

commit;

-- Re-enable for any subsequent tests
alter table public.appointment_events enable trigger notify_on_appointment_event;

-- Cleanup
delete from public.appointment_events where appointment_id in (
  select id from public.appointments where tenant_id = 'aaaaaaa3-0000-0000-0000-000000000001'
);
delete from public.appointments where tenant_id = 'aaaaaaa3-0000-0000-0000-000000000001';
delete from public.guest_contacts where tenant_id = 'aaaaaaa3-0000-0000-0000-000000000001';
delete from public.availability_rules where tenant_id = 'aaaaaaa3-0000-0000-0000-000000000001';
delete from public.services where tenant_id = 'aaaaaaa3-0000-0000-0000-000000000001';
delete from public.memberships where tenant_id = 'aaaaaaa3-0000-0000-0000-000000000001';
delete from public.tenants where id = 'aaaaaaa3-0000-0000-0000-000000000001';

\echo 'OK — admin push dispatch tests passed.'
