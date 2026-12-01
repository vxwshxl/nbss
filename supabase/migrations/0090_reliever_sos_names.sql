-- ===========================================================================
-- A guard reliever sees the names on the SOS alerts they hear.
--
-- Every reliever hears every SOS (0089), and the alert's own page (sos_map) already
-- shows them who raised it, from where, who is answering and everyone on duty at
-- that site. Away from the site, though, a reliever may not read those people's
-- profiles (0088 opens them only while standing inside it), so the SOS list showed
-- "Someone" for the raiser. Now a reliever may also read:
--
--   · whoever raised an alert they were sent, open or closed;
--   · while it is open, everyone answering it and everyone checked in at its site.
--
-- Only names and the rest of a profile row; their positions, check-ins and routes
-- still open only while the reliever stands inside the site (0088).
-- ===========================================================================

create or replace function sos_relief_people() returns uuid[]
language sql stable security definer set search_path = public
as $$
  select case when my_role() = 'guard_reliever'::user_role then (
    with heard as (
      select s.id, s.site_id, s.raised_by, s.status
      from sos_alerts s
      join sos_notifications n on n.alert_id = s.id and n.profile_id = auth.uid()
    )
    select coalesce(array_agg(distinct x.id), '{}') from (
      select h.raised_by as id from heard h
      union
      select k.profile_id from sos_acknowledgements k
      join heard h on h.id = k.alert_id and h.status in ('active', 'acknowledged')
      union
      select a.guard_id from attendance a
      join heard h on h.site_id = a.site_id and h.status in ('active', 'acknowledged')
      where a.check_out_at is null
    ) x
    where x.id is not null
  ) else '{}'::uuid[] end
$$;

grant execute on function sos_relief_people() to authenticated;

drop policy if exists profiles_sos_relief_read on profiles;
create policy profiles_sos_relief_read on profiles for select to authenticated
  using (id in (select unnest(sos_relief_people())));
