-- book_appointment_as_staff tests.
-- Run via `make test-db`.

\set ON_ERROR_STOP on

\echo '== book_appointment_as_staff =='

-- ----------------------------------------------------------------------------
-- Pre-test cleanup
-- ----------------------------------------------------------------------------

delete from public.appointment_events where appointment_id in (
  select id from public.appointments where tenant_id = '77777777-7777-7777-7777-777777777777'
);
delete from public.appointments where tenant_id = '77777777-7777-7777-7777-777777777777';
delete from public.guest_contacts where tenant_id = '77777777-7777-7777-7777-777777777777';
delete from public.availability_rules where tenant_id = '77777777-7777-7777-7777-777777777777';
delete from public.services where tenant_id = '77777777-7777-7777-7777-777777777777';
delete from public.memberships where tenant_id = '77777777-7777-7777-7777-777777777777';
delete from public.tenants where id = '77777777-7777-7777-7777-777777777777';
delete from auth.users where id in (
  '00000000-0000-0000-0000-000000bb0001',
  '00000000-0000-0000-0000-000000bb0002'
);

-- ----------------------------------------------------------------------------
-- Setup: tenant + service + Monday-only rule, one staff user + one customer.
-- ----------------------------------------------------------------------------

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000bb0001', 'staff-bb@example.com'),
  ('00000000-0000-0000-0000-000000bb0002', 'customer-bb@example.com')
on conflict (id) do nothing;

insert into public.tenants (id, slug, name, timezone, default_locale)
values ('77777777-7777-7777-7777-777777777777', 'staff-book', 'Staff Book', 'Europe/Berlin', 'en');

insert into public.services (id, tenant_id, name, duration_minutes, min_notice_min, max_advance_days)
values (
  '66666666-6666-6666-6666-666666666666',
  '77777777-7777-7777-7777-777777777777',
  'Staff Consultation',
  30,
  0,
  3650
);

-- Mon (dow=1) 09:00–17:00 in Berlin. 20:00 falls outside published hours.
insert into public.availability_rules (tenant_id, day_of_week, start_time, end_time)
values ('77777777-7777-7777-7777-777777777777', 1, '09:00', '17:00');

insert into public.memberships (tenant_id, user_id, role) values
  ('77777777-7777-7777-7777-777777777777', '00000000-0000-0000-0000-000000bb0001', 'admin'),
  ('77777777-7777-7777-7777-777777777777', '00000000-0000-0000-0000-000000bb0002', 'customer');

commit;

-- ----------------------------------------------------------------------------
-- Test: happy path — staff books inside published hours, gets back a token,
-- the row carries created_by_user_id set to the staff uid.
-- ----------------------------------------------------------------------------

\echo '-- happy path --'

begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000bb0001","role":"authenticated"}', true);

do $$
declare
  result record;
  row_created_by uuid;
begin
  select * into result
  from public.book_appointment_as_staff(
    '77777777-7777-7777-7777-777777777777',
    '66666666-6666-6666-6666-666666666666',
    '2026-06-15 07:00+00'::timestamptz,  -- 09:00 Berlin (CEST = UTC+2)
    'Walk-In Jane',
    'walkin-jane@example.com',
    null,
    null
  );

  if result.appointment_id is null then raise exception 'expected appointment_id'; end if;
  if result.manage_token is null or length(result.manage_token) < 32 then
    raise exception 'expected manage token of at least 32 chars';
  end if;

  select created_by_user_id into row_created_by
  from public.appointments where id = result.appointment_id;
  if row_created_by <> '00000000-0000-0000-0000-000000bb0001' then
    raise exception 'expected created_by_user_id = staff.id, got %', row_created_by;
  end if;
end;
$$;

commit;

-- ----------------------------------------------------------------------------
-- Test: repeat customer — booking the same email a second time MUST NOT
-- create a duplicate guest_contacts row.
-- ----------------------------------------------------------------------------

\echo '-- repeat customer upsert --'

begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000bb0001","role":"authenticated"}', true);

do $$
declare
  count_before int;
  count_after int;
begin
  select count(*) into count_before
  from public.guest_contacts
  where tenant_id = '77777777-7777-7777-7777-777777777777'
    and email = 'walkin-jane@example.com';

  -- Pick a different slot for the same email.
  perform * from public.book_appointment_as_staff(
    '77777777-7777-7777-7777-777777777777',
    '66666666-6666-6666-6666-666666666666',
    '2026-06-15 07:30+00'::timestamptz,
    'Walk-In Jane (updated)',
    'walkin-jane@example.com',
    null,
    null
  );

  select count(*) into count_after
  from public.guest_contacts
  where tenant_id = '77777777-7777-7777-7777-777777777777'
    and email = 'walkin-jane@example.com';

  if count_after <> 1 then
    raise exception 'expected 1 guest_contacts row for walkin-jane@, got %', count_after;
  end if;
  if count_before <> 1 then
    raise exception 'expected the first booking to have populated the row, got %', count_before;
  end if;
end;
$$;

commit;

-- ----------------------------------------------------------------------------
-- Test: non-staff (customer role membership) is rejected with `forbidden`.
-- ----------------------------------------------------------------------------

\echo '-- non-staff rejected --'

begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000bb0002","role":"authenticated"}', true);

do $$
declare saw_forbidden boolean := false;
begin
  begin
    perform * from public.book_appointment_as_staff(
      '77777777-7777-7777-7777-777777777777',
      '66666666-6666-6666-6666-666666666666',
      '2026-06-15 08:00+00'::timestamptz,
      'Sneaky',
      'sneaky@example.com',
      null,
      null
    );
  exception when others then
    if sqlerrm = 'forbidden' then saw_forbidden := true;
    else raise exception 'unexpected error %, expected forbidden', sqlerrm;
    end if;
  end;
  if not saw_forbidden then
    raise exception 'expected forbidden for customer-role caller';
  end if;
end;
$$;

rollback;

-- ----------------------------------------------------------------------------
-- Test: anon role has no execute grant. PostgREST surfaces this as a
-- permission-denied before the function body runs.
-- ----------------------------------------------------------------------------

\echo '-- anon has no execute grant --'

begin;
set local role anon;

do $$
declare saw_denied boolean := false;
begin
  begin
    perform * from public.book_appointment_as_staff(
      '77777777-7777-7777-7777-777777777777',
      '66666666-6666-6666-6666-666666666666',
      '2026-06-15 08:00+00'::timestamptz,
      'Stranger',
      'stranger@example.com',
      null,
      null
    );
  exception when insufficient_privilege then
    saw_denied := true;
  end;
  if not saw_denied then
    raise exception 'expected permission-denied for anon caller';
  end if;
end;
$$;

rollback;

-- ----------------------------------------------------------------------------
-- Test: overlap with an existing appointment still raises slot_taken (the
-- EXCLUDE constraint is still in force; staff override only applies to the
-- availability window).
-- ----------------------------------------------------------------------------

\echo '-- overlap still rejected --'

begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000bb0001","role":"authenticated"}', true);

do $$
declare saw_slot_taken boolean := false;
begin
  begin
    perform * from public.book_appointment_as_staff(
      '77777777-7777-7777-7777-777777777777',
      '66666666-6666-6666-6666-666666666666',
      '2026-06-15 07:15+00'::timestamptz,  -- overlaps the 07:00–07:30 booking
      'Collider',
      'collide@example.com',
      null,
      null
    );
  exception when others then
    if sqlerrm = 'slot_taken' then saw_slot_taken := true;
    else raise exception 'unexpected error %, expected slot_taken', sqlerrm;
    end if;
  end;
  if not saw_slot_taken then
    raise exception 'expected slot_taken on overlapping booking';
  end if;
end;
$$;

commit;

-- ----------------------------------------------------------------------------
-- Test: outside published hours — staff override succeeds where the public
-- RPC would have raised slot_unavailable.
-- ----------------------------------------------------------------------------

\echo '-- outside-hours succeeds for staff --'

begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000bb0001","role":"authenticated"}', true);

do $$
declare result record;
begin
  -- 20:00 Berlin = 18:00 UTC, outside the 09:00–17:00 Mon rule.
  select * into result
  from public.book_appointment_as_staff(
    '77777777-7777-7777-7777-777777777777',
    '66666666-6666-6666-6666-666666666666',
    '2026-06-15 18:00+00'::timestamptz,
    'After Hours',
    'afterhours@example.com',
    null,
    'Customer asked to be squeezed in past close.'
  );
  if result.appointment_id is null then
    raise exception 'expected staff override to insert outside published hours';
  end if;

  -- The public RPC for the same input MUST still refuse.
  declare saw_unavail boolean := false;
  begin
    begin
      perform * from public.book_appointment(
        'staff-book',
        '66666666-6666-6666-6666-666666666666',
        '2026-06-15 18:30+00'::timestamptz,
        'Public Jane',
        'public-jane@example.com',
        null,
        null
      );
    exception when others then
      if sqlerrm = 'slot_unavailable' then saw_unavail := true;
      else raise exception 'unexpected error from public book_appointment: %', sqlerrm;
      end if;
    end;
    if not saw_unavail then
      raise exception 'expected slot_unavailable on the public RPC at 18:30 UTC';
    end if;
  end;
end;
$$;

commit;

-- ----------------------------------------------------------------------------
-- Cleanup
-- ----------------------------------------------------------------------------

delete from public.appointment_events where appointment_id in (
  select id from public.appointments where tenant_id = '77777777-7777-7777-7777-777777777777'
);
delete from public.appointments where tenant_id = '77777777-7777-7777-7777-777777777777';
delete from public.guest_contacts where tenant_id = '77777777-7777-7777-7777-777777777777';
delete from public.availability_rules where tenant_id = '77777777-7777-7777-7777-777777777777';
delete from public.services where tenant_id = '77777777-7777-7777-7777-777777777777';
delete from public.memberships where tenant_id = '77777777-7777-7777-7777-777777777777';
delete from public.tenants where id = '77777777-7777-7777-7777-777777777777';
delete from auth.users where id in (
  '00000000-0000-0000-0000-000000bb0001',
  '00000000-0000-0000-0000-000000bb0002'
);

\echo 'OK — book_appointment_as_staff tests passed.'
