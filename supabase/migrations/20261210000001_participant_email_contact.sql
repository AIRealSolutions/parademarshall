-- Participant emails go to the entry's responsible contact.
--
-- Application status changes, staging instructions and parade-day passes
-- were addressed to recipient_id (the account that typed the application),
-- so the email address entered on the application itself was never used.
-- This trigger fills recipient_address from the application's
-- responsible_contact_email for those emails; the delivery worker already
-- prefers recipient_address over the account's email. In-app notifications
-- still go to the account. Pending emails already queued are corrected too.

create function public.application_contact_for(p_related_table text, p_related_id uuid)
returns text
language sql stable security definer set search_path = public as $$
  select nullif(trim(app.responsible_contact_email), '')
  from public.applications app
  where p_related_table = 'applications' and app.id = p_related_id
  union all
  select nullif(trim(app.responsible_contact_email), '')
  from public.staging_assignments a
  join public.parade_units u on u.id = a.unit_id
  join public.applications app on app.id = u.application_id
  where p_related_table = 'staging_assignments' and a.id = p_related_id
  limit 1;
$$;

create function public.notifications_participant_address() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.channel = 'email' and new.recipient_address is null
     and new.related_table in ('applications', 'staging_assignments') then
    new.recipient_address := public.application_contact_for(new.related_table, new.related_id);
  end if;
  return new;
end $$;

create trigger notifications_participant_address before insert on public.notifications
  for each row execute function public.notifications_participant_address();

update public.notifications n
   set recipient_address = public.application_contact_for(n.related_table, n.related_id)
 where n.status = 'pending' and n.channel = 'email' and n.recipient_address is null
   and n.related_table in ('applications', 'staging_assignments');
