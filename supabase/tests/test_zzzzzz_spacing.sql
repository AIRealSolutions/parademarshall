-- Staging spacing: the layout reports each placed unit's own length and its
-- separation, so the map can draw the unit and the gap behind it to scale.
\set ON_ERROR_STOP 1

-- Act as a director of an event that has a unit placed.
select set_config('request.jwt.claim.sub', (
  select r.user_id::text from public.event_roles r
   where r.role = 'parade_director'
     and r.event_id = (select event_id from public.staging_assignments where status <> 'released' limit 1)
   limit 1), false);
select set_config('test.spacing_event', (select event_id::text from public.staging_assignments where status <> 'released' limit 1), false);
set role authenticated;
do $$
declare a jsonb; u record;
begin
  select e into a
    from jsonb_array_elements(public.staging_layout(current_setting('test.spacing_event')::uuid) -> 'zones') z,
         jsonb_array_elements(z -> 'lanes') l,
         jsonb_array_elements(l -> 'blocks') b,
         jsonb_array_elements(b -> 'assignments') e
   limit 1;
  assert a is not null, 'no placed unit in the layout';
  select footprint_length_ft, separation_ft into u from public.parade_units where id = (a ->> 'unit_id')::uuid;
  assert (a ->> 'footprint_length_ft')::numeric = u.footprint_length_ft, a::text;
  assert (a ->> 'separation_ft')::numeric = u.separation_ft, a::text;
  assert (a ->> 'occupied_length_ft')::numeric >= u.footprint_length_ft + u.separation_ft, a::text;
end $$;
reset role;
\echo 'spacing: ok'
