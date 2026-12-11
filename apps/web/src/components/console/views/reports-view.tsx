import { fetchAll } from "@nbss/shared/paging";
import { CalendarCheck, CalendarX2, Clock, TriangleAlert } from "lucide-react";

import { PageHeader } from "@/components/console/page-header";
import { PeopleTabs } from "@/components/console/people-tabs";
import { readPeople, workerLabel } from "@/lib/people";
import { ReportsWorkspace, type GuardReport, type SiteReport } from "@/components/console/reports-workspace";
import { StatCard } from "@/components/console/stat-card";
import { registerBetween, tallyRegister } from "@/lib/attendance-register";
import { requireRole } from "@/lib/auth";
import { istDate, istInstant } from "@/lib/roster";
import { supabaseServer } from "@/lib/supabase/server";


function defaults(): { from: string; to: string } {
  const today = istDate(new Date());
  return { from: `${today.slice(0, 8)}01`, to: today };
}

const isDate = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** The request's clock, read once. */
function nowMs(): number {
  return Date.now();
}

/** Attendance for payroll and billing: days, hours, lateness and exceptions per guard and per site. */
/** `siteId`: one site's workspace reports on that site alone. */
export async function ReportsView({ searchParams, siteId }: { searchParams: Promise<{ from?: string; to?: string; people?: string }>; siteId?: string }) {
  await requireRole("admin", "supervisor");
  const q = await searchParams;
  const people = readPeople(q.people);
  const d = defaults();
  const from = isDate(q.from) ? q.from! : d.from;
  const to = isDate(q.to) ? q.to! : d.to;
  const start = istInstant(from, "00:00").toISOString();
  const end = new Date(istInstant(to, "00:00").getTime() + 86_400_000).toISOString();

  const supabase = await supabaseServer();
  const [guards, sites, att, shifts, sos] = await Promise.all([
    fetchAll(supabase.from("profiles").select("id, full_name, employee_code, trade, role").in("role", ["guard", "guard_reliever", "field_officer"]).order("full_name")),
    supabase.from("sites").select("id, name, district, guards_required").match(siteId ? { id: siteId } : {}).order("name"),
    // A page at a time: a month of a few hundred guards is thousands of rows.
    fetchAll(
      supabase
        .from("attendance")
        .select("guard_id, site_id, check_in_at, worked_minutes, overtime_minutes, status, device_flag, off_roster")
        .gte("check_in_at", start)
        .lt("check_in_at", end)
        .match(siteId ? { site_id: siteId } : {}),
    ),
    fetchAll(supabase.from("shifts").select("guard_id, site_id, status, replaces_shift, replaced_by_shift").gte("starts_at", start).lt("starts_at", end).match(siteId ? { site_id: siteId } : {})),
    fetchAll(supabase.from("sos_alerts").select("site_id").gte("raised_at", start).lt("raised_at", end).match(siteId ? { site_id: siteId } : {})),
  ]);

  // Everyone who checks in, or only Guards or Housekeepers (?people=).
  const kept = (guards.data ?? []).filter((g) => people === "all" || (people === "housekeeping") === (g.trade === "housekeeping"));
  const keptIds = new Set(kept.map((g) => g.id));
  const A = (att.data ?? []).filter((a) => people === "all" || keptIds.has(a.guard_id));
  const S = (shifts.data ?? []).filter((s) => people === "all" || (s.guard_id != null && keptIds.has(s.guard_id)));
  const dayOf = (iso: string | null) => (iso ? istDate(new Date(iso)) : "");

  // Absent and Present come from the register the Attendance page draws, so the two pages
  // agree: a rostered day that ended with no check-in that day is Absent (counted by day,
  // a duty handed to someone else is not held against the guard).
  const register = await registerBetween(supabase, from, to, { siteId, now: nowMs(), guardIds: people === "all" ? null : [...keptIds] });
  const regBy = (pick: (r: (typeof register)[number]) => string) => {
    const m = new Map<string, typeof register>();
    for (const r of register) m.set(pick(r), [...(m.get(pick(r)) ?? []), r]);
    return m;
  };
  const regByGuard = regBy((r) => r.guardId);
  const regBySite = regBy((r) => r.siteId);

  const guardRows: GuardReport[] = kept
    .map((g) => {
      const mine = A.filter((a) => a.guard_id === g.id && a.status !== "rejected");
      const sh = S.filter((s) => s.guard_id === g.id);
      return {
        id: g.id,
        name: g.full_name,
        code: g.employee_code,
        role: workerLabel(g.trade, g.role),
        days: new Set(mine.map((a) => dayOf(a.check_in_at))).size,
        shifts: mine.length,
        workedMinutes: mine.reduce((n, a) => n + (a.worked_minutes ?? 0), 0),
        overtimeMinutes: mine.reduce((n, a) => n + (a.overtime_minutes ?? 0), 0),
        // Late days, not late punches, as days present are counted.
        late: new Set(mine.filter((a) => a.status === "late").map((a) => dayOf(a.check_in_at))).size,
        absent: tallyRegister(regByGuard.get(g.id) ?? []).absent,
        replaced: sh.filter((s) => s.replaced_by_shift).length,
        covered: sh.filter((s) => s.replaces_shift).length,
        flagged: mine.filter((a) => a.device_flag).length,
        offRoster: mine.filter((a) => a.off_roster).length,
      };
    })
    .filter((r) => r.shifts > 0 || r.absent > 0 || r.replaced > 0);

  const siteRows: SiteReport[] = (sites.data ?? []).map((s) => {
    const here = A.filter((a) => a.site_id === s.id && a.status !== "rejected");
    const t = tallyRegister(regBySite.get(s.id) ?? []);
    return {
      id: s.id,
      name: s.name,
      district: s.district,
      required: s.guards_required,
      daysStaffed: new Set(here.map((a) => dayOf(a.check_in_at))).size,
      guards: new Set(here.map((a) => a.guard_id)).size,
      workedMinutes: here.reduce((n, a) => n + (a.worked_minutes ?? 0), 0),
      present: t.present,
      absent: t.absent,
      rate: t.rate,
      sos: (sos.data ?? []).filter((x) => x.site_id === s.id).length,
    };
  });

  const total = guardRows.reduce((n, r) => n + r.workedMinutes, 0);
  return (
    <div className="space-y-6">
      <PageHeader title="Reports" action={<PeopleTabs value={people} />} />
      <div className="stagger grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4 max-lg:[&>:last-child:nth-child(odd)]:col-span-2">
        <StatCard label="Hours worked" value={(total / 60).toFixed(0)} hint={`${from} to ${to}`} icon={Clock} tone="emerald" />
        <StatCard label="Shifts worked" value={String(guardRows.reduce((n, r) => n + r.shifts, 0))} hint={`${guardRows.length} ${people === "housekeeping" ? "housekeepers" : people === "guard" ? "guards" : "people"}`} icon={CalendarCheck} tone="sky" />
        <StatCard label="Absent" value={String(guardRows.reduce((n, r) => n + r.absent, 0))} hint="Rostered, no check-in" icon={CalendarX2} tone="rose" />
        <StatCard label="Flagged check-ins" value={String(guardRows.reduce((n, r) => n + r.flagged + r.offRoster, 0))} hint="Other phone or off the roster" icon={TriangleAlert} tone="amber" />
      </div>
      <ReportsWorkspace from={from} to={to} guards={guardRows} sites={siteRows} />
    </div>
  );
}
