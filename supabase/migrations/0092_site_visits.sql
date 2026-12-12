-- Site visits: auto-tracked when a field officer or guard reliever's
-- location ping falls inside any site's geofence.

create table site_visits (
  id            bigint generated always as identity primary key,
  guard_id      uuid not null references profiles(id),
  attendance_id uuid not null references attendance(id),
  site_id       uuid not null references sites(id),
  entered_at    timestamptz not null default now(),
  exited_at     timestamptz,
  enter_lat     double precision,
  enter_lng     double precision,
  exit_lat      double precision,
  exit_lng      double precision,
  pings_inside  integer not null default 1
);

create index site_visits_guard on site_visits (guard_id, entered_at desc);
create index site_visits_site on site_visits (site_id, entered_at desc);
create index site_visits_attendance on site_visits (attendance_id);
create unique index site_visits_open on site_visits (guard_id, site_id) where exited_at is null;

alter table site_visits enable row level security;
create policy site_visits_staff on site_visits for select using (is_staff());

-- Replace record_positions: when the caller is on field duty (site_id is null),
-- check every active site's fence for each stored point. If the person is inside
-- a site they had not entered yet, open a visit; if they were inside and are now
-- outside, close it.

create or replace function record_positions(p_points jsonb, p_device_id text default null)
returns jsonb
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_guard   uuid := auth.uid();
  v_role    user_role;
  v_open    attendance%rowtype;
  v_mode    tracking_mode;
  v_floor   interval;
  v_last    timestamptz;
  v_pt      record;
  v_at      timestamptz;
  v_fence   record;
  v_stored  integer := 0;
  v_newest  record;
  v_newest_at timestamptz;
  v_newest_inside boolean;
  v_newest_distance double precision;
  v_site    record;
  v_visit   site_visits%rowtype;
  v_inside  boolean;
begin
  if v_guard is null then
    return jsonb_build_object('tracked', false, 'reason', 'not_signed_in');
  end if;

  select role into v_role from profiles where id = v_guard and active;
  if v_role is null or v_role not in ('guard', 'supervisor', 'field_officer', 'guard_reliever') then
    return jsonb_build_object('tracked', false, 'reason', 'not_a_guard');
  end if;

  select * into v_open from attendance
  where guard_id = v_guard and check_out_at is null
  order by check_in_at desc nulls last limit 1;
  if not found then
    return jsonb_build_object('tracked', false, 'reason', 'not_on_duty');
  end if;

  if jsonb_typeof(p_points) <> 'array' or jsonb_array_length(p_points) = 0 then
    return jsonb_build_object('tracked', true, 'stored', 0, 'reason', 'empty');
  end if;

  v_mode  := tracking_mode_for(v_open.site_id);
  v_floor := case when v_mode = 'emergency' then interval '2 seconds' else interval '5 seconds' end;

  select max(recorded_at) into v_last from guard_location_history
  where guard_id = v_guard and attendance_id = v_open.id;

  for v_pt in
    select (p ->> 'lat')::double precision        as lat,
           (p ->> 'lng')::double precision        as lng,
           coalesce((p ->> 'accuracy_m')::double precision, 9999) as acc,
           (p ->> 'heading')::double precision    as heading,
           (p ->> 'speed_mps')::double precision  as speed,
           (p ->> 'battery')::smallint            as battery,
           (p ->> 'charging')::boolean            as charging,
           (p ->> 'at')::double precision         as at_ms
    from jsonb_array_elements(p_points) p
    order by (p ->> 'at')::double precision nulls last
    limit 500
  loop
    continue when v_pt.lat is null or v_pt.lng is null
      or v_pt.lat not between -90 and 90 or v_pt.lng not between -180 and 180
      or v_pt.acc > 1000;

    v_at := least(now(), greatest(v_open.check_in_at,
              coalesce(to_timestamp(v_pt.at_ms / 1000.0), now())));
    continue when v_last is not null and v_at < v_last + v_floor;

    -- Field duty has no site, so no boundary: inside and distance stay empty.
    if v_open.site_id is null then
      select null::boolean as inside, null::double precision as distance_m into v_fence;
    else
      select inside, distance_m into v_fence from site_fence_check(v_open.site_id, v_pt.lat, v_pt.lng);
    end if;

    insert into guard_location_history (
      guard_id, site_id, attendance_id, lat, lng, accuracy_m, heading, speed_mps,
      battery, charging, inside_fence, distance_m, mode, recorded_at, device_reported_at,
      ping_reason, device_id, received_at
    ) values (
      v_guard, v_open.site_id, v_open.id, v_pt.lat, v_pt.lng, v_pt.acc,
      case when v_pt.heading between 0 and 360 then v_pt.heading end,
      case when v_pt.speed >= 0 then v_pt.speed end,
      case when v_pt.battery between 0 and 100 then v_pt.battery end, v_pt.charging,
      v_fence.inside, v_fence.distance_m, v_mode, v_at,
      to_timestamp(v_pt.at_ms / 1000.0), 'batch', p_device_id, now()
    );

    v_last := v_at;
    v_stored := v_stored + 1;
    v_newest := v_pt;
    v_newest_at := v_at;
    v_newest_inside := v_fence.inside;
    v_newest_distance := v_fence.distance_m;

    -- ── site visit tracking for field duty ──
    if v_open.site_id is null then
      -- Nearby sites: bounding box ~5 km (0.045°) pre-filter, then precise fence check
      for v_site in
        select s.id from sites s
        where s.active and s.lat is not null
          and s.lat between v_pt.lat - 0.045 and v_pt.lat + 0.045
          and s.lng between v_pt.lng - 0.045 and v_pt.lng + 0.045
      loop
        select (site_fence_check(v_site.id, v_pt.lat, v_pt.lng)).inside into v_inside;

        select * into v_visit from site_visits
        where guard_id = v_guard and site_id = v_site.id and exited_at is null;

        if v_inside and not found then
          insert into site_visits (guard_id, attendance_id, site_id, entered_at, enter_lat, enter_lng)
          values (v_guard, v_open.id, v_site.id, v_at, v_pt.lat, v_pt.lng)
          on conflict (guard_id, site_id) where exited_at is null do nothing;
        elsif v_inside and found then
          update site_visits set pings_inside = pings_inside + 1
          where id = v_visit.id;
        elsif not v_inside and found then
          update site_visits
          set exited_at = v_at, exit_lat = v_pt.lat, exit_lng = v_pt.lng
          where id = v_visit.id;
        end if;
      end loop;
      -- Close any open visits for sites now far away (person moved out of bbox)
      update site_visits set exited_at = v_at, exit_lat = v_pt.lat, exit_lng = v_pt.lng
      where guard_id = v_guard and exited_at is null
        and site_id not in (
          select s.id from sites s
          where s.active and s.lat is not null
            and s.lat between v_pt.lat - 0.045 and v_pt.lat + 0.045
            and s.lng between v_pt.lng - 0.045 and v_pt.lng + 0.045
        );
    end if;
  end loop;

  if v_stored > 0 then
    insert into guard_positions as gp (
      guard_id, site_id, attendance_id, lat, lng, accuracy_m, heading, speed_mps,
      battery, charging, inside_fence, distance_m, mode, recorded_at, device_reported_at,
      ping_reason, device_id, received_at
    ) values (
      v_guard, v_open.site_id, v_open.id, v_newest.lat, v_newest.lng, v_newest.acc,
      case when v_newest.heading between 0 and 360 then v_newest.heading end,
      case when v_newest.speed >= 0 then v_newest.speed end,
      case when v_newest.battery between 0 and 100 then v_newest.battery end, v_newest.charging,
      v_newest_inside, v_newest_distance, v_mode, v_newest_at,
      to_timestamp(v_newest.at_ms / 1000.0), 'batch', p_device_id, now()
    )
    on conflict (guard_id) do update set
      site_id = excluded.site_id, attendance_id = excluded.attendance_id,
      lat = excluded.lat, lng = excluded.lng, accuracy_m = excluded.accuracy_m,
      heading = excluded.heading, speed_mps = excluded.speed_mps,
      battery = coalesce(excluded.battery, gp.battery), charging = coalesce(excluded.charging, gp.charging),
      inside_fence = excluded.inside_fence, distance_m = excluded.distance_m,
      mode = excluded.mode, recorded_at = excluded.recorded_at,
      device_reported_at = excluded.device_reported_at, ping_reason = excluded.ping_reason,
      device_id = excluded.device_id, received_at = excluded.received_at
    where gp.recorded_at <= excluded.recorded_at or gp.attendance_id is distinct from excluded.attendance_id;
  else
    update guard_positions set received_at = now() where guard_id = v_guard;
  end if;

  update profiles set last_seen_at = now() where id = v_guard;
  if p_device_id is not null then
    update guard_devices set last_seen_at = now() where profile_id = v_guard and device_id = p_device_id;
    if v_stored > 0 then
      update guard_devices set battery = coalesce(v_newest.battery, battery), charging = coalesce(v_newest.charging, charging)
      where profile_id = v_guard and device_id = p_device_id;
    end if;
  end if;

  return jsonb_build_object(
    'tracked', true,
    'stored', v_stored,
    'mode', v_mode,
    'site_id', v_open.site_id,
    'inside_fence', v_newest_inside,
    'server_time', now()
  );
end;
$$;
