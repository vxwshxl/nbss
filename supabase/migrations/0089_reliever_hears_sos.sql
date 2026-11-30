-- ===========================================================================
-- Guard relievers hear every SOS.
--
-- A reliever covers guards across sites, so an alarm anywhere is theirs to answer:
-- every active guard reliever is now among an SOS's recipients (audience 'staff',
-- so the app opens the alert's own page and map). Being notified is what lets them
-- read the alert, its map and who is responding (sos_read, sos_map and sos_people
-- already open to anyone notified), wherever they are and whether or not they are
-- on duty. Test relievers hear only test sites' alerts, live ones only live sites'.
-- ===========================================================================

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

select pg_temp.patch('sos_recipients',
  array[$q$  -- The client: only once$q$],
  array[$q$  -- Every guard reliever, on duty or not, on the alert's own side (test or live).
  select p.id, 'staff'::sos_audience
  from profiles p, alert
  where p.active and p.role = 'guard_reliever'
    and p.id <> alert.raised_by
    and p.is_test = (select s.is_test from sites s where s.id = alert.site_id)

  union

  -- The client: only once$q$]);
