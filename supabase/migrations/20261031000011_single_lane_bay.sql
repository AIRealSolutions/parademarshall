-- Bay Street stages a single lane on each side of South Howe Street:
-- West Bay eastbound and East Bay westbound.
--
-- Removes every lane after lane 1 on the West Bay (WBAY) and East Bay (EBAY)
-- staging zones. A unit placed in a removed lane is taken off the staging
-- map (its assignment is deleted) and returns to the unplaced list, so the
-- director can place it again; each one is reported with a NOTICE.
-- Restrictions on the removed lanes and blocks go with them.
--
-- On a new database this runs before seed.sql and changes nothing; the seed
-- itself now creates one lane on each side.
do $$
declare
  r record;
  v_count integer := 0;
begin
  for r in
    select u.name as unit, z.street_name as street, l.lane_number as lane, b.block_number as block
      from public.staging_assignments a
      join public.parade_units u on u.id = a.unit_id
      join public.staging_blocks b on b.id = a.block_id
      join public.staging_lanes l on l.id = b.lane_id
      join public.staging_zones z on z.id = l.zone_id
     where z.code in ('WBAY', 'EBAY') and l.lane_number > 1 and a.status <> 'released'
     order by z.street_name, l.lane_number, b.block_number, a.start_offset_ft
  loop
    raise notice 'Unplaced % (was % lane %, block %): Bay Street now has one lane.',
      r.unit, r.street, r.lane, r.block;
    v_count := v_count + 1;
  end loop;

  delete from public.staging_assignments a
   using public.staging_blocks b, public.staging_lanes l, public.staging_zones z
   where b.id = a.block_id and l.id = b.lane_id and z.id = l.zone_id
     and z.code in ('WBAY', 'EBAY') and l.lane_number > 1;

  delete from public.staging_lanes l
   using public.staging_zones z
   where z.id = l.zone_id and z.code in ('WBAY', 'EBAY') and l.lane_number > 1;

  update public.staging_zones
     set description = 'One lane, eastbound. Carries Caswell and Lord traffic east to the merge at South Howe Street.'
   where code = 'WBAY'
     and description = 'Carries Caswell and Lord traffic east to the merge at South Howe Street.';
  update public.staging_zones
     set description = 'Main lineup, one lane, westbound. Units face west toward South Howe Street; the front is nearest the merge. Atlantic and Rhett empty onto it.'
   where code = 'EBAY'
     and description = 'Main lineup. Units face west toward South Howe Street; the front is nearest the merge. Atlantic and Rhett empty onto it.';

  if v_count > 0 then
    raise notice '% unit(s) need placing again on the Staging Map.', v_count;
  end if;
end $$;
