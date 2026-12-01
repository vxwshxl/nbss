// Checks 0088 (guard relievers): runs as the TEST accounts inside one transaction, then
// ROLLS BACK. Nothing persists. Run: node scripts/check-guard-reliever.mjs
// Pass a migration file to try it first, inside the same rolled-back transaction.
//
// TEST-G2 is made a guard reliever for the run; TEST-G1 is checked in at Load site 01.
import { readFileSync } from "node:fs";
import { connect } from "./db.mjs";
const c = await connect();
const SITE = "070e33c8-cbd5-417d-a3c4-61669538108d"; // Load site 01 (test)
const IN = [26.4015, 90.2797]; // inside Load site 01
const OUT = [26.5, 90.1]; // nowhere near a site
const ok = [], bad = [];
const check = (name, cond, extra = "") => (cond ? ok : bad).push(`${cond ? "✓" : "✗"} ${name} ${cond ? "" : extra}`);
async function as(uid, sql, params = []) {
  await c.query("savepoint s");
  try {
    await c.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: uid, role: "authenticated" }), uid]);
    await c.query("set local role authenticated");
    const r = await c.query(sql, params);
    await c.query("reset role");
    await c.query("release savepoint s");
    return { rows: r.rows };
  } catch (e) {
    await c.query("rollback to savepoint s");
    return { error: e.message };
  }
}
// What the reliever can read of the other guard, right now.
async function sees(rel, g1) {
  const r = await as(
    rel,
    `select (select count(*)::int from guard_positions where guard_id = $1) pos,
            (select count(*)::int from attendance where guard_id = $1 and check_out_at is null) att,
            (select count(*)::int from profiles where id = $1) prof,
            (select count(*)::int from sites where id = $2) site,
            (select count(*)::int from sites) sites,
            relief_site_ids() relief`,
    [g1, SITE],
  );
  return r.rows?.[0] ?? { error: r.error };
}
try {
  await c.query("begin");
  if (process.argv[2]) await c.query(readFileSync(process.argv[2], "utf8"));
  const rel = (await c.query("select id from profiles where employee_code='TEST-G2'")).rows[0].id;
  const g1 = (await c.query("select id from profiles where employee_code='TEST-G1'")).rows[0].id;
  await c.query("update profiles set role='guard_reliever' where id=$1", [rel]);
  // Clear any open duty the test accounts left behind.
  await c.query("update attendance set check_out_at = now() where guard_id = any($1) and check_out_at is null", [[rel, g1]]);
  await c.query("delete from guard_positions where guard_id = any($1)", [[rel, g1]]);

  // The other guard, on duty at Load site 01 with a live position.
  let r = await as(g1, "select punch_in($1, $2, $3, 10) j", [SITE, ...IN]);
  check("TEST-G1 checks in at Load site 01", r.rows?.[0]?.j?.ok, JSON.stringify(r.error ?? r.rows?.[0]));
  await c.query("update attendance set check_in_at = now() - interval '1 hour' where guard_id = $1 and check_out_at is null", [g1]);
  r = await as(g1, "select record_position($1, $2, 8) j", IN);
  check("TEST-G1 tracked", r.rows?.[0]?.j?.stored === true, JSON.stringify(r.error ?? r.rows?.[0]));

  // Not checked in: sites yes, people no.
  let s = await sees(rel, g1);
  check("off duty: every site visible", s.site === 1 && s.sites > 1, JSON.stringify(s));
  check("off duty: nobody visible", s.pos === 0 && s.att === 0 && s.prof === 0 && s.relief?.length === 0, JSON.stringify(s));

  // Checks in from anywhere, as a field officer.
  r = await as(rel, "select punch_in(null, $1, $2, 20) j", OUT);
  check("reliever checks in anywhere, no site", r.rows?.[0]?.j?.ok && r.rows[0].j.site_id === null, JSON.stringify(r.error ?? r.rows?.[0]));
  await c.query("update attendance set check_in_at = now() - interval '1 hour' where guard_id = $1 and check_out_at is null", [rel]);
  // now() is frozen in one transaction: the check-in's own trail point too, or the next fix is throttled.
  await c.query("update guard_location_history set recorded_at = now() - interval '1 hour' where guard_id = $1 and ping_reason = 'check_in' and recorded_at = now()", [rel]);
  r = await as(rel, "select record_positions($1::jsonb) j", [JSON.stringify([{ lat: OUT[0], lng: OUT[1], accuracy_m: 9, at: Date.now() }])]);
  check("reliever tracked outside any site", r.rows?.[0]?.j?.tracked === true && r.rows[0].j.stored === 1, JSON.stringify(r.error ?? r.rows?.[0]));
  s = await sees(rel, g1);
  check("on duty, outside a site: nobody visible", s.pos === 0 && s.att === 0 && s.prof === 0, JSON.stringify(s));

  // Walks into Load site 01.
  await c.query("update guard_positions set lat = $2, lng = $3, recorded_at = now() where guard_id = $1", [rel, ...IN]);
  s = await sees(rel, g1);
  check("inside the site: relief_site_ids is that site", s.relief?.length === 1 && s.relief[0] === SITE, JSON.stringify(s));
  check("inside the site: sees the guard there (position, check-in, name)", s.pos === 1 && s.att === 1 && s.prof === 1, JSON.stringify(s));
  const att = (await c.query("select id from attendance where guard_id = $1 and check_out_at is null", [g1])).rows[0].id;
  r = await as(rel, "select guard_trail($1) j", [att]);
  check("inside the site: may read the guard's route", !r.error && r.rows?.[0]?.j?.points?.length >= 1, JSON.stringify(r.error ?? r.rows?.[0]));
  r = await as(rel, "select may_read_site_channel($1) ok", [`site:${SITE}`]);
  check("inside the site: may join the site's live channel", r.rows?.[0]?.ok === true, JSON.stringify(r.error ?? r.rows?.[0]));
  r = await as(rel, "update shifts set notes = notes where site_id = $1 returning id", [SITE]);
  check("inside the site: still cannot change the roster", !r.error && r.rows.length === 0, JSON.stringify(r.error ?? r.rows));

  // Walks out again: gone with the next position.
  await c.query("update guard_positions set lat = $2, lng = $3, recorded_at = now() where guard_id = $1", [rel, ...OUT]);
  s = await sees(rel, g1);
  check("left the site: nobody visible again", s.pos === 0 && s.att === 0 && s.prof === 0 && s.relief?.length === 0, JSON.stringify(s));
  r = await as(rel, "select guard_trail($1) j", [att]);
  check("left the site: route refused", !!r.error, JSON.stringify(r.rows?.[0]));
  r = await as(rel, "select may_read_site_channel($1) ok", [`site:${SITE}`]);
  check("left the site: live channel refused", r.rows?.[0]?.ok === false, JSON.stringify(r.error ?? r.rows?.[0]));

  // A silent phone inside the site stops seeing after 15 minutes.
  await c.query("update guard_positions set lat = $2, lng = $3, recorded_at = now() - interval '20 minutes' where guard_id = $1", [rel, ...IN]);
  s = await sees(rel, g1);
  check("stale position inside: nobody visible", s.pos === 0 && s.relief?.length === 0, JSON.stringify(s));
  await c.query("update guard_positions set recorded_at = now() where guard_id = $1", [rel]);

  // Checks out from anywhere; tracking and sight stop.
  r = await as(rel, "select punch_out($1, $2, 15) j", OUT);
  check("reliever checks out anywhere", r.rows?.[0]?.j?.ok, JSON.stringify(r.error ?? r.rows?.[0]));
  s = await sees(rel, g1);
  check("checked out: nobody visible", s.pos === 0 && s.att === 0 && s.prof === 0 && s.relief?.length === 0, JSON.stringify(s));
  r = await as(rel, "select record_position($1, $2, 8) j", IN);
  check("checked out: not tracked", r.rows?.[0]?.j?.tracked === false, JSON.stringify(r.error ?? r.rows?.[0]));

  // Every SOS reaches a reliever (0089), on duty or not, wherever they are.
  const alert = (await c.query("insert into sos_alerts (site_id, raised_by, lat, lng) values ($1, $2, $3, $4) returning id", [SITE, g1, ...IN])).rows[0].id;
  const heard = (await c.query("select audience from sos_recipients($1) where profile_id = $2", [alert, rel])).rows[0];
  check("an SOS reaches the reliever (staff audience)", heard?.audience === "staff", JSON.stringify(heard));
  await c.query("insert into sos_notifications (alert_id, profile_id, audience) select $1, profile_id, audience from sos_recipients($1) on conflict do nothing", [alert]);
  r = await as(rel, "select (select count(*)::int from sos_alerts where id = $1) n, sos_map($1) is not null map", [alert]);
  check("off duty and away: reads the alert and its map", r.rows?.[0]?.n === 1 && r.rows[0].map === true, JSON.stringify(r.error ?? r.rows?.[0]));
  // 0091: a test site's SOS rings no live phone.
  const sides = (await c.query("select count(*) filter (where not p.is_test)::int live, count(*) filter (where p.is_test)::int test from sos_recipients($1) r join profiles p on p.id = r.profile_id", [alert])).rows[0];
  check("a test site's SOS reaches test accounts only", sides.live === 0 && sides.test > 0, JSON.stringify(sides));
  // 0090: the SOS list names the raiser, and the people at the site, while away.
  r = await as(rel, "select p.full_name from sos_alerts s join profiles p on p.id = s.raised_by where s.id = $1", [alert]);
  check("off duty and away: the SOS list names who raised it", r.rows?.length === 1, JSON.stringify(r.error ?? r.rows));
  const mapped = (await as(rel, "select sos_map($1) m", [alert])).rows?.[0]?.m;
  const raiserRow = mapped?.people?.find((p) => p.id === g1);
  check("the alert's map shows who raised it and from where", raiserRow?.role === "raiser" && raiserRow.lat != null, JSON.stringify(raiserRow));
  r = await as(rel, "select (select count(*)::int from guard_positions where guard_id = $1) pos, (select count(*)::int from attendance where guard_id = $1) att", [g1]);
  check("away: still no positions or check-ins from the tables", r.rows?.[0]?.pos === 0 && r.rows[0].att === 0, JSON.stringify(r.error ?? r.rows?.[0]));
  r = await as(rel, "select acknowledge_sos($1, 'responding') j", [alert]);
  check("may answer it", !r.error, r.error);
  // Someone else on duty there (TEST-SUP): named while the alert is open, not after.
  const other = (await c.query("select id from profiles where employee_code = 'TEST-SUP'")).rows[0].id;
  await c.query("update attendance set check_out_at = now() where guard_id = $1 and check_out_at is null", [other]);
  await c.query("insert into attendance (guard_id, site_id, check_in_at, check_in_lat, check_in_lng) values ($1, $2, now() - interval '30 minutes', $3, $4)", [other, SITE, ...IN]);
  r = await as(rel, "select count(*)::int n from profiles where id = $1", [other]);
  check("open SOS: names everyone checked in at its site", r.rows?.[0]?.n === 1, JSON.stringify(r.error ?? r.rows?.[0]));
  await c.query("update sos_alerts set status = 'resolved', closed_at = now() where id = $1", [alert]);
  r = await as(rel, "select (select count(*)::int from profiles where id = $1) other, (select count(*)::int from profiles where id = $2) raiser", [other, g1]);
  check("closed SOS: the raiser still named, the site's people no longer", r.rows?.[0]?.other === 0 && r.rows[0].raiser === 1, JSON.stringify(r.error ?? r.rows?.[0]));

  // Others unchanged.
  r = await as(g1, "select relief_site_ids() ids, (select count(*)::int from sites) n");
  check("a guard gets no relief sites", r.rows?.[0]?.ids?.length === 0, JSON.stringify(r.error ?? r.rows?.[0]));
} catch (e) {
  bad.push("✗ crashed: " + e.message);
} finally {
  await c.query("rollback");
  await c.end();
}
console.log([...ok, ...bad].join("\n"));
console.log(`\n${ok.length} passed, ${bad.length} failed. Rolled back.`);
