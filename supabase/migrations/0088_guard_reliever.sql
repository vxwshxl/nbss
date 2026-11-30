-- ===========================================================================
-- Guard relievers check in anywhere, and see a site's people while inside it.
--
-- A guard reliever (0087) covers guards across sites:
--
--   · They check in and out from anywhere, as a field officer does (0082): the
--     check-in has no site, and they are tracked live until they check out (or the
--     12-hour automatic check-out closes a forgotten one).
--   · They see every site: the map shows them all.
--   · They see the people at a site (who is on duty, posted or rostered there, their
--     positions and routes, an SOS there) only while their own live position is
--     inside that site's boundary. As soon as they walk out, the next position they
--     send takes it away again. Checked out, or a phone silent for 15 minutes, they
--     see nobody.
--
-- relief_site_ids() is the sites a reliever is standing in now. It only ever grants
-- reading: a reliever changes nothing at a site (no roster, postings or handovers).
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Where the reliever is now.
-- ---------------------------------------------------------------------------

-- The active sites whose boundary holds the reliever's latest position, while they are
-- checked in and that position is under 15 minutes old. Empty for anyone else.
create or replace function relief_site_ids() returns uuid[]
language sql stable security definer set search_path = public
as $$
  select case when my_role() = 'guard_reliever'::user_role then (
    select coalesce(array_agg(s.id), '{}')
    from guard_positions gp
    join attendance a on a.id = gp.attendance_id and a.guard_id = gp.guard_id and a.check_out_at is null
    join sites s on s.active
    cross join lateral site_fence_check(s.id, gp.lat, gp.lng) f
    where gp.guard_id = auth.uid()
      and gp.recorded_at > now() - interval '15 minutes'
      and f.inside
  ) else '{}'::uuid[] end
$$;

-- The people a reliever may see while inside a site: anyone posted, rostered around
-- today or checked in there (now or earlier today), the site's client, and the office
-- (so names still show). Nobody while they are not inside a site.
create or replace function relief_people() returns uuid[]
language sql stable security definer set search_path = public
as $$
  with mine as (select unnest(relief_site_ids()) as site_id)
  select coalesce(array_agg(distinct x.id), '{}') from (
    select p.id from profiles p where p.role in ('admin', 'field_officer')
    union select sp.guard_id from site_postings sp join mine using (site_id) where sp.active
    union select sh.guard_id from shifts sh join mine using (site_id)
      where sh.starts_at < now() + interval '1 day' and sh.ends_at > now() - interval '1 day'
    union select a.guard_id from attendance a join mine using (site_id)
      where a.check_out_at is null or a.check_in_at > now() - interval '1 day'
    union select s.client_id from sites s join mine on mine.site_id = s.id
  ) x
  where x.id is not null and exists (select 1 from mine)
$$;

-- What a person may look at, at a site: the office everywhere, a supervisor at their
-- own sites (oversees_site), a reliever at the site they are standing in.
create or replace function sees_site(p_site uuid) returns boolean
language sql stable security definer set search_path = public
as $$ select oversees_site(p_site) or coalesce(p_site = any (relief_site_ids()), false) $$;

grant execute on function relief_site_ids() to authenticated;
grant execute on function relief_people() to authenticated;
grant execute on function sees_site(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Reading: one more permissive policy per table, alongside the staff ones. The
-- Test / Live restrictive policies still apply on top.
-- ---------------------------------------------------------------------------

drop policy if exists sites_reliever_read on sites;
create policy sites_reliever_read on sites for select to authenticated
  using ((select my_role()) = 'guard_reliever'::user_role);

drop policy if exists attendance_relief_read on attendance;
create policy attendance_relief_read on attendance for select to authenticated
  using (site_id in (select unnest(relief_site_ids())));

drop policy if exists positions_relief_read on guard_positions;
create policy positions_relief_read on guard_positions for select to authenticated
  using (site_id in (select unnest(relief_site_ids())));

drop policy if exists history_relief_read on guard_location_history;
create policy history_relief_read on guard_location_history for select to authenticated
  using (site_id in (select unnest(relief_site_ids())));

drop policy if exists shifts_relief_read on shifts;
create policy shifts_relief_read on shifts for select to authenticated
  using (site_id in (select unnest(relief_site_ids())));

drop policy if exists site_postings_relief_read on site_postings;
create policy site_postings_relief_read on site_postings for select to authenticated
  using (site_id in (select unnest(relief_site_ids())));

drop policy if exists sos_relief_read on sos_alerts;
create policy sos_relief_read on sos_alerts for select to authenticated
  using (site_id in (select unnest(relief_site_ids())));

drop policy if exists profiles_relief_read on profiles;
create policy profiles_relief_read on profiles for select to authenticated
  using (id in (select unnest(relief_people())));

-- ---------------------------------------------------------------------------
-- Functions. Each is patched from its live definition, so nothing else in it
-- changes; a pattern that is not found stops the migration.
-- ---------------------------------------------------------------------------

create or replace function pg_temp.patch(p_fn text, p_from text[], p_to text[]) returns void
language plpgsql as $$
declare
  d text;
  i integer;
begin
  d := pg_get_functiondef(p_fn::regproc);
  for i in 1 .. array_length(p_from, 1) loop
    if position(p_from[i] in d) = 0 then
      raise exception '%: "%" not found', p_fn, p_from[i];
    end if;
    d := replace(d, p_from[i], p_to[i]);
  end loop;
  execute d;
end;
$$;

-- Check in and out from anywhere, as a field officer: no site, no boundary.
select pg_temp.patch('punch_in',
  array[$q$v_role not in ('guard', 'supervisor', 'field_officer')$q$,
        $q$'Only guards, supervisors and field officers check in.'$q$,
        $q$if v_role = 'field_officer' then$q$],
  array[$q$v_role not in ('guard', 'supervisor', 'field_officer', 'guard_reliever')$q$,
        $q$'Only guards, guard relievers, supervisors and field officers check in.'$q$,
        $q$if v_role in ('field_officer', 'guard_reliever') then$q$]);

select pg_temp.patch('punch_out',
  array[$q$v_role not in ('guard', 'supervisor', 'field_officer')$q$,
        $q$'Only guards, supervisors and field officers check out.'$q$],
  array[$q$v_role not in ('guard', 'supervisor', 'field_officer', 'guard_reliever')$q$,
        $q$'Only guards, guard relievers, supervisors and field officers check out.'$q$]);

-- Tracked until they check out.
select pg_temp.patch('record_position',
  array[$q$v_role not in ('guard', 'supervisor', 'field_officer')$q$],
  array[$q$v_role not in ('guard', 'supervisor', 'field_officer', 'guard_reliever')$q$]);

select pg_temp.patch('record_positions',
  array[$q$v_role not in ('guard', 'supervisor', 'field_officer')$q$],
  array[$q$v_role not in ('guard', 'supervisor', 'field_officer', 'guard_reliever')$q$]);

select pg_temp.patch('send_location_pin',
  array[$q$('guard', 'supervisor', 'field_officer', 'admin', 'developer')$q$],
  array[$q$('guard', 'guard_reliever', 'supervisor', 'field_officer', 'admin', 'developer')$q$]);

-- A guard's route, the site's live channel and an SOS there: open to a reliever while
-- they are inside the site, as to its supervisor.
select pg_temp.patch('guard_trail', array['oversees_site('], array['sees_site(']);
select pg_temp.patch('may_read_site_channel', array['oversees_site('], array['sees_site(']);
select pg_temp.patch('sos_map', array['oversees_site('], array['sees_site(']);
select pg_temp.patch('sos_people', array['oversees_site('], array['sees_site(']);
