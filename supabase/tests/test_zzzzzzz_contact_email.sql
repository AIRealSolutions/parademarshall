-- Participant emails go to the application's responsible contact email,
-- not the email of the account that typed the application.
\set ON_ERROR_STOP 1

do $$
declare
  v_app public.applications;
  v_assignment uuid;
  v_addr text;
  v_got text;
begin
  select * into v_app from public.applications limit 1;

  insert into public.notifications (event_id, recipient_id, channel, subject, body, related_table, related_id)
  values (v_app.event_id, v_app.submitted_by, 'email', 't', 't', 'applications', v_app.id)
  returning recipient_address into v_addr;
  assert v_addr = v_app.responsible_contact_email, format('application email went to %s', v_addr);

  select a.id, app.responsible_contact_email into v_assignment, v_addr
  from public.staging_assignments a
  join public.parade_units u on u.id = a.unit_id
  join public.applications app on app.id = u.application_id
  limit 1;
  if v_assignment is not null then
    insert into public.notifications (event_id, recipient_id, channel, subject, body, related_table, related_id)
    values (v_app.event_id, v_app.submitted_by, 'email', 't', 't', 'staging_assignments', v_assignment)
    returning recipient_address into v_got;
    assert v_got = v_addr, format('staging email went to %s', v_got);
  end if;

  -- In-app notifications and explicit addresses are left alone.
  insert into public.notifications (event_id, recipient_id, channel, subject, body, related_table, related_id)
  values (v_app.event_id, v_app.submitted_by, 'in_app', 't', 't', 'applications', v_app.id)
  returning recipient_address into v_addr;
  assert v_addr is null;
  insert into public.notifications (event_id, recipient_id, channel, subject, body, related_table, related_id, recipient_address)
  values (v_app.event_id, v_app.submitted_by, 'email', 't', 't', 'applications', v_app.id, 'other@example.test')
  returning recipient_address into v_addr;
  assert v_addr = 'other@example.test';

  delete from public.notifications where subject = 't';
end $$;

\echo 'contact email: ok'

-- Staff can correct an entry's details at any status; the change is audited.
create temp table t_app as select id from public.applications where event_id = test.id('ev27') and status not in ('draft') limit 1;
grant select on t_app to authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', false);
set role authenticated;
update public.applications set responsible_contact_email = 'fixed@example.test', entry_name = 'Corrected entry'
 where id = (select id from t_app);
reset role;
do $$ begin
  assert (select responsible_contact_email from public.applications where id = (select id from t_app)) = 'fixed@example.test',
    'director could not correct the entry';
  assert exists (select 1 from public.audit_logs where table_name = 'applications' and record_id = (select id from t_app)
                   and new_data ->> 'responsible_contact_email' = 'fixed@example.test'), 'correction not audited';
end $$;
-- A participant cannot edit an entry once it is past draft / needs information.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000004', false);
set role authenticated;
update public.applications set responsible_contact_email = 'nope@example.test' where id = (select id from t_app);
reset role;
do $$ begin
  assert (select responsible_contact_email from public.applications where id = (select id from t_app)) = 'fixed@example.test';
end $$;
\echo 'entry corrections: ok'
