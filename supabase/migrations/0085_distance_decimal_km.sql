-- ===========================================================================
-- A kilometre or more reads as a rounded decimal: "147.8km", not "147km 848m".
--
-- The leftover-metres form was hard to scan; one decimal place is clearer. Under
-- a kilometre still reads in whole metres ("850m"); an exact kilometre drops the
-- ".0" ("1km"). punch_in / punch_out call fmt_metres unchanged, so only this
-- function moves.
-- ===========================================================================

create or replace function fmt_metres(m double precision) returns text
language sql immutable
as $$
  select case
    when m is null then '?'
    when round(m) < 1000 then round(m)::text || 'm'
    when round(m)::bigint % 1000 = 0 then (round(m)::bigint / 1000)::text || 'km'
    else trim(to_char(m / 1000.0, 'FM999990.0')) || 'km'
  end
$$;
