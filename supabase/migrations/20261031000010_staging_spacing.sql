-- Staging spacing on the map.
--
-- staging_layout() now reports each assigned unit's own length and its
-- separation allowance, so the map can draw every staging spot to scale: the
-- unit's length on the curb, then the separation gap behind it, with free curb
-- left in the block's status colour. Otherwise unchanged from 20261031000009.

create or replace function public.staging_layout(p_event_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.is_event_staff(p_event_id) then
    raise exception 'Not permitted' using errcode = '42501';
  end if;
  return (
    with lanes as (
      select l.*, z.event_id,
             coalesce(l.geometry, public.lane_display_geometry(
               z.geometry, l.lane_number, count(*) over (partition by l.zone_id)::int)) as display_geom
      from public.staging_lanes l join public.staging_zones z on z.id = l.zone_id
      where z.event_id = p_event_id
    ), blocks as (
      select b.*, la.zone_id,
             sum(b.usable_length_ft) over (partition by b.lane_id order by b.block_number) as cum_end,
             sum(b.usable_length_ft) over (partition by b.lane_id) as lane_total,
             la.display_geom as lane_geom
      from public.staging_blocks b join lanes la on la.id = b.lane_id
    ), block_json as (
      select b.lane_id, b.block_number, jsonb_build_object(
        'id', b.id, 'block_number', b.block_number,
        'usable_length_ft', b.usable_length_ft, 'permitted_width_ft', b.permitted_width_ft,
        'base_status', b.base_status,
        'effective_status', public.block_effective_status(b.id),
        'safety_restricted', public.block_has_safety_restriction(b.id),
        'accessibility_notes', b.accessibility_notes, 'turning_notes', b.turning_notes,
        'restriction_notes', b.restriction_notes,
        'geometry', st_asgeojson(coalesce(b.geometry, case when b.lane_geom is not null then
            st_linesubstring(b.lane_geom,
              least(1, greatest(0, (b.cum_end - b.usable_length_ft) / b.lane_total)),
              least(1, greatest(0, b.cum_end / b.lane_total))) end), 6)::jsonb,
        'assignments', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', a.id, 'unit_id', a.unit_id, 'unit_name', u.name, 'sequence_number', u.sequence_number,
            'unit_status', u.status, 'start_offset_ft', a.start_offset_ft,
            'occupied_length_ft', a.occupied_length_ft,
            'footprint_length_ft', u.footprint_length_ft, 'separation_ft', u.separation_ft,
            'status', a.status,
            'flag_reason', a.flag_reason, 'override_reason', a.override_reason,
            'instructions_sent_at', a.instructions_sent_at) order by a.start_offset_ft)
          from public.staging_assignments a join public.parade_units u on u.id = a.unit_id
          where a.block_id = b.id and a.status <> 'released'), '[]'::jsonb)
      ) as j
      from blocks b
    ), lane_json as (
      select la.zone_id, la.lane_number, jsonb_build_object(
        'id', la.id, 'lane_number', la.lane_number, 'direction', la.direction, 'width_ft', la.width_ft,
        'geometry', st_asgeojson(la.display_geom, 6)::jsonb,
        'surveyed', la.geometry is not null,
        'blocks', coalesce((select jsonb_agg(bj.j order by bj.block_number)
                            from block_json bj where bj.lane_id = la.id), '[]'::jsonb)
      ) as j
      from lanes la
    )
    select jsonb_build_object(
      'zones', coalesce(jsonb_agg(jsonb_build_object(
        'id', z.id, 'code', z.code, 'street_name', z.street_name, 'description', z.description,
        'primary_use', z.primary_use, 'field_validated', z.field_validated,
        'feeds_into_zone_id', z.feeds_into_zone_id,
        'feeds_into', (select f.street_name from public.staging_zones f where f.id = z.feeds_into_zone_id),
        'flow_notes', z.flow_notes,
        'geometry', st_asgeojson(z.geometry, 6)::jsonb,
        'length_ft', round((st_length(z.geometry::geography) * 3.28084)::numeric, 0),
        'lanes', coalesce((select jsonb_agg(lj.j order by lj.lane_number)
                           from lane_json lj where lj.zone_id = z.id), '[]'::jsonb)
      ) order by z.sort_order), '[]'::jsonb),
      'route', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', r.id, 'sequence', r.sequence, 'name', r.name, 'length_ft', r.length_ft,
          'field_validated', r.field_validated, 'geometry', st_asgeojson(r.geometry, 6)::jsonb)
          order by r.sequence), '[]'::jsonb) from public.route_segments r where r.event_id = p_event_id),
      'checkpoints', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', c.id, 'code', c.code, 'name', c.name, 'sequence', c.sequence,
          'is_merge_point', c.is_merge_point, 'is_finish', c.is_finish, 'field_validated', c.field_validated,
          'geometry', st_asgeojson(c.location, 6)::jsonb) order by c.sequence), '[]'::jsonb)
          from public.checkpoints c where c.event_id = p_event_id),
      'restrictions', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', r.id, 'status', r.status, 'reason', r.reason, 'is_safety', r.is_safety,
          'zone_id', r.zone_id, 'lane_id', r.lane_id, 'block_id', r.block_id,
          'responsible_authority', r.responsible_authority,
          'effective_from', r.effective_from, 'effective_to', r.effective_to,
          'active', r.effective_from <= now() and (r.effective_to is null or r.effective_to > now()))
          order by r.effective_from desc), '[]'::jsonb)
          from public.restrictions r where r.event_id = p_event_id)
    )
    from public.staging_zones z where z.event_id = p_event_id
  );
end $$;
