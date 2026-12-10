-- Resending participant communications.
--
-- 1. assignment_instruction_messages(): the staging instruction emails as they
--    would be sent now, so the director can preview them (after editing the
--    arrival instructions or moving placements) before anything is queued.
-- 2. queue_assignment_instructions(..., p_resend): with p_resend, queues fresh
--    instructions for every approved placement, including those already sent,
--    marked as an update. Older instruction emails still waiting are cancelled
--    so nobody gets two versions.
-- 3. resend_notification(): queues a copy of an earlier email (for example a
--    status update that went to the wrong address). The copy is addressed to
--    the application's responsible contact as it is now.

create function public.assignment_instruction_messages(
  p_event_id uuid, p_site_url text default null, p_resend boolean default false
) returns table (
  assignment_id uuid, unit_name text, recipient text, subject text, body text, sent_at timestamptz
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_event public.events;
  v_site text := nullif(rtrim(coalesce(p_site_url, ''), '/'), '');
begin
  if not public.is_event_director(p_event_id) then
    raise exception 'Only the director may send arrival instructions' using errcode = '42501';
  end if;
  if v_site is not null and v_site !~ '^https?://[^\s/]+$' then
    raise exception 'Invalid site address' using errcode = '22023';
  end if;
  select * into v_event from public.events where id = p_event_id;

  return query
  select a.id, u.name, nullif(trim(app.responsible_contact_email), ''),
         format('%s%s %s: staging instructions for %s',
                case when p_resend and a.instructions_sent_at is not null then 'UPDATED: ' else '' end,
                v_event.year, v_event.name, u.name),
         format(E'%sYour unit "%s" (entry "%s") is assigned to:\n\n  %s, lane %s, block %s (about %s ft from the block start)\n%s\n%s\n\n%s',
                case when p_resend and a.instructions_sent_at is not null
                     then E'These instructions replace any we sent you earlier.\n\n' else '' end,
                u.name, app.entry_name, z.street_name, l.lane_number, b.block_number,
                round(a.start_offset_ft),
                case when u.sequence_number is not null then format('  Lineup position: %s', u.sequence_number) else '' end,
                coalesce(v_event.settings ->> 'arrival_instructions', ''),
                case when v_site is not null then
                  format(E'Your parade pass, dashboard sign and live status:\n  %s/pass/%s\n\nShow the pass to a staging marshal when you arrive, on your phone or printed. Anyone with this link can see your pass, so share it only with your unit.',
                         v_site, u.pass_token)
                else 'Show your parade-day pass (on your entry page) to a staging marshal when you arrive.' end),
         a.instructions_sent_at
  from public.staging_assignments a
  join public.parade_units u on u.id = a.unit_id
  join public.applications app on app.id = u.application_id
  join public.staging_blocks b on b.id = a.block_id
  join public.staging_lanes l on l.id = b.lane_id
  join public.staging_zones z on z.id = l.zone_id
  where a.event_id = p_event_id and a.status = 'approved'
    and app.status in ('assigned', 'checked_in')
    and (p_resend or a.instructions_sent_at is null)
  order by u.sequence_number nulls last, u.name;
end $$;

revoke execute on function public.assignment_instruction_messages(uuid, text, boolean) from public, anon;
grant execute on function public.assignment_instruction_messages(uuid, text, boolean) to authenticated;

drop function public.queue_assignment_instructions(uuid, text);

create function public.queue_assignment_instructions(
  p_event_id uuid, p_site_url text default null, p_resend boolean default false
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  -- assignment_instruction_messages() checks the caller and the site address.
  with m as (
    select * from public.assignment_instruction_messages(p_event_id, p_site_url, p_resend)
  ), replaced as (
    -- An older version still waiting to go out is replaced by the new one.
    update public.notifications n set status = 'cancelled', error = 'Replaced by updated instructions'
     where n.status = 'pending' and n.related_table = 'staging_assignments'
       and n.related_id in (select assignment_id from m)
    returning n.id
  ), queued as (
    insert into public.notifications (event_id, recipient_id, channel, subject, body, related_table, related_id, recipient_address)
    select p_event_id, app.submitted_by, 'email', m.subject, m.body, 'staging_assignments', m.assignment_id, m.recipient
    from m
    join public.staging_assignments a on a.id = m.assignment_id
    join public.parade_units u on u.id = a.unit_id
    join public.applications app on app.id = u.application_id
    returning related_id
  )
  update public.staging_assignments a set instructions_sent_at = now()
    from queued q where a.id = q.related_id;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

revoke execute on function public.queue_assignment_instructions(uuid, text, boolean) from public, anon;
grant execute on function public.queue_assignment_instructions(uuid, text, boolean) to authenticated;

create function public.resend_notification(p_notification_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v public.notifications;
  v_id uuid;
begin
  select * into v from public.notifications where id = p_notification_id;
  if not found then raise exception 'Notification not found' using errcode = 'P0002'; end if;
  if v.event_id is null or not public.is_event_director(v.event_id) then
    raise exception 'Only the director may resend notifications' using errcode = '42501';
  end if;
  if v.channel = 'in_app' or v.status = 'pending' then
    raise exception 'Only sent, failed or cancelled email and SMS can be resent' using errcode = '22023';
  end if;
  -- recipient_address is left empty so the current contact address is used.
  insert into public.notifications (event_id, recipient_id, channel, subject, body, related_table, related_id)
  values (v.event_id, v.recipient_id, v.channel, v.subject, v.body, v.related_table, v.related_id)
  returning id into v_id;
  return v_id;
end $$;

revoke execute on function public.resend_notification(uuid) from public, anon;
grant execute on function public.resend_notification(uuid) to authenticated;
