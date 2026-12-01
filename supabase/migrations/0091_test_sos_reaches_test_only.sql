-- ===========================================================================
-- An SOS at a test site reaches test accounts only.
--
-- sos_recipients fans an alert out to the guards at the site, the district's guards,
-- anyone on duty within 5 km, the office, the site's supervisor, every guard reliever
-- and the client. Only the reliever branch (0089) looked at Test / Live, so an SOS
-- raised at a test site (Load site 01, say) rang about seventy live phones: the office
-- and every live guard on duty nearby. raise_sos and renotify_unanswered_sos both read
-- this function, so the alarm and its once-a-minute repeats went to all of them.
--
-- Now every branch passes one filter at the end: when the alert's site is a test
-- site, only test accounts (is_test) are kept. Alerts at live sites are unchanged.
-- ===========================================================================

create or replace function sos_recipients(p_alert_id uuid)
returns table(profile_id uuid, audience sos_audience)
language sql stable security definer set search_path = public
as $$
  with alert as (
    select a.*, coalesce(a.lat, s.lat) as at_lat, coalesce(a.lng, s.lng) as at_lng, s.district,
           s.is_test as site_is_test
    from sos_alerts a join sites s on s.id = a.site_id
    where a.id = p_alert_id
  ),
  -- Each guard's districts: where they are posted, rostered today, or checked in now.
  guard_districts as (
    select sp.guard_id, s.district from site_postings sp join sites s on s.id = sp.site_id
    where sp.active and s.active
    union
    select sh.guard_id, s.district from shifts sh join sites s on s.id = sh.site_id
    where sh.status in ('scheduled', 'in_progress')
      and sh.starts_at < now() + interval '18 hours' and sh.ends_at > now() - interval '6 hours'
    union
    select at.guard_id, s.district from attendance at join sites s on s.id = at.site_id
    where at.check_out_at is null
  ),
  everyone(who, aud) as (
    -- Everyone checked in at the same site.
    select a.guard_id, 'on_duty_guard'::sos_audience
    from attendance a, alert
    where a.site_id = alert.site_id
      and a.check_out_at is null
      and a.guard_id <> alert.raised_by

    union

    -- Every active guard of the district, on duty or not.
    select p.id, 'on_duty_guard'::sos_audience
    from profiles p
    join guard_districts gd on gd.guard_id = p.id
    cross join alert
    where p.active and p.role = 'guard'
      and p.id <> alert.raised_by
      and alert.district is not null and gd.district is not null
      and lower(trim(gd.district)) = lower(trim(alert.district))

    union

    -- On duty nearby: within 5 km, whatever the district says.
    select a.guard_id, 'on_duty_guard'::sos_audience
    from attendance a
    join sites s on s.id = a.site_id
    left join guard_positions gp on gp.guard_id = a.guard_id
      and coalesce(gp.received_at, gp.recorded_at) > now() - interval '20 minutes'
    cross join alert
    where a.check_out_at is null
      and a.guard_id <> alert.raised_by
      and a.site_id <> alert.site_id
      and s.active
      and geo_distance_m(alert.at_lat, alert.at_lng, coalesce(gp.lat, s.lat), coalesce(gp.lng, s.lng)) <= 5000

    union

    -- The office, and the supervisor of the site where it was raised.
    select p.id, 'staff'::sos_audience
    from profiles p, alert
    where p.active and p.id = any (office_ids(alert.site_id))
      and p.id <> alert.raised_by

    union

    -- Every guard reliever, on duty or not.
    select p.id, 'staff'::sos_audience
    from profiles p, alert
    where p.active and p.role = 'guard_reliever'
      and p.id <> alert.raised_by

    union

    -- The client: only once their site is actually deployed (a guard posted there, or
    -- someone checked in), so a site still being set up never alarms the customer.
    select s.client_id, 'client'::sos_audience
    from sites s, alert
    where s.id = alert.site_id
      and s.client_id is not null
      and s.notify_client_on_sos
      and s.active
      and (exists (select 1 from site_postings sp where sp.site_id = s.id and sp.active)
           or exists (select 1 from attendance at where at.site_id = s.id and at.check_out_at is null))
  )
  select e.who, e.aud
  from everyone e
  join profiles p on p.id = e.who
  cross join alert
  -- A test site's alert stays on the test side. A guard reliever is also kept to
  -- their own side the other way (0089): a test reliever hears no live alert.
  where (p.is_test or not alert.site_is_test)
    and (p.role <> 'guard_reliever' or p.is_test = alert.site_is_test)
$$;
