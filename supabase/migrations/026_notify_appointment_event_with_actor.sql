-- 026_notify_appointment_event_with_actor: forward `by_user_id` from the
-- audit row to the Edge Function as `actor_user_id` so the dispatcher can
-- decide whether to fan out admin push notifications. Without it, every
-- action looks anonymous and we either spam staff with pushes about their
-- own actions or suppress legitimate customer-originated events.
--
-- Body shape after this migration:
--   { appointment_id, event, actor_user_id }
--
-- `actor_user_id` may be null (guest token actions). The Edge Function
-- tolerates the field being absent for forward/backward compatibility.

create or replace function public.notify_appointment_event()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, vault, pg_temp
as $$
declare
  v_url   text;
  v_key   text;
  v_event text;
  v_to    text;
begin
  if new.event_type = 'created' then
    v_event := 'booked';
  elsif new.event_type = 'rescheduled' then
    v_event := 'rescheduled';
  elsif new.event_type = 'status_changed' then
    v_to := new.payload->>'to';
    if v_to = 'cancelled' then
      v_event := 'cancelled';
    elsif v_to = 'confirmed' then
      v_event := 'confirmed';
    end if;
  end if;

  if v_event is null then
    return new;
  end if;

  begin
    select decrypted_secret into v_url
      from vault.decrypted_secrets where name = 'app.notify_url';
    select decrypted_secret into v_key
      from vault.decrypted_secrets where name = 'app.service_role_key';
  exception when others then
    return new;
  end;

  if v_url is null or v_key is null then
    return new;
  end if;

  perform net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'Authorization', 'Bearer ' || v_key
               ),
    body    := jsonb_build_object(
                 'appointment_id', new.appointment_id,
                 'event', v_event,
                 'actor_user_id', new.by_user_id
               )
  );

  return new;
exception when others then
  raise warning 'notify_appointment_event: dispatch failed (event=%, appt=%): %',
    new.event_type, new.appointment_id, SQLERRM;
  return new;
end;
$$;

drop trigger if exists notify_on_appointment_event on public.appointment_events;
create trigger notify_on_appointment_event
  after insert on public.appointment_events
  for each row execute function public.notify_appointment_event();
