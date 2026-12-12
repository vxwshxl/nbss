import { fetchAll } from "@nbss/shared/paging";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CalendarRange, CircleHelp, UserRoundX, Users } from "lucide-react";

import { PageHeader } from "@/components/console/page-header";
import {
  RosterWorkspace,
  type RosterGuard,
  type RosterShift,
  type RosterSite,
} from "@/components/console/roster-workspace";
import { StatCard } from "@/components/console/stat-card";
import { requireRoleSession } from "@/lib/auth";
import { istDay, istDate, istInstant, readBreaks } from "@/lib/roster";
import { supabaseServer } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Roster" };
export const dynamic = "force-dynamic";

type Person = { full_name: string; employee_code: string; phone: string | null };
/** The request's clock, read once. */
function nowMs(): number {
  return Date.now();
}

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

/**
 * Who guards where. Each guard has one standing post; the week's shifts are
 * written from it, and cover shifts are added by hand. The page answers the
 * three questions a supervisor asks every evening: is every site staffed, who
 * has not turned up, and who checked in somewhere they were not sent.
 */
export default async function RosterPage({ searchParams }: { searchParams: Promise<{ site?: string }> }) {
  const session = await requireRoleSession("admin", "supervisor");
  // A link to one site's roster opens that site's own Roster page, not a popup over everything.
  const { site: only } = await searchParams;
  if (only && /^[0-9a-f-]{36}$/i.test(only)) redirect(`/console/sites/${only.toLowerCase()}/roster`);
  const supabase = await supabaseServer();

  const from = istInstant(istDay(-1), "00:00");
  const to = istInstant(istDay(7), "00:00");

  const [sites, postings, guards, shifts, open, offRoster] = await Promise.all([
    supabase.from("sites").select("id, name, client_name, district, guards_required, grace_minutes").eq("active", true).order("name"),
    supabase
      .from("site_postings")
      .select("id, site_id, guard_id, starts, ends, days, dates, breaks, profiles!site_postings_guard_id_fkey(full_name, employee_code, phone)")
      .eq("active", true),
    // Guards, housekeepers (guards by trade) and supervisors: anyone who can be posted to a site.
    supabase.from("profiles").select("id, full_name, employee_code, phone, role, trade").in("role", ["guard", "supervisor", "field_officer", "guard_reliever"]).eq("active", true).order("full_name"),
    fetchAll(
      supabase
        .from("shifts")
        .select("id, site_id, guard_id, starts_at, ends_at, status, notes, posting_id, shift_type, replaces_shift")
        .neq("status", "cancelled")
        .gte("ends_at", from.toISOString())
        .lt("starts_at", to.toISOString())
        .order("starts_at")
    ),
    supabase.from("attendance").select("id, guard_id, site_id").is("check_out_at", null),
    supabase
      .from("attendance")
      .select("id, guard_id, site_id, check_in_at, profiles!attendance_guard_id_fkey(full_name, employee_code, phone), sites(name)")
      .eq("off_roster", true)
      .eq("status", "pending_review")
      .order("check_in_at", { ascending: false })
      .limit(50),
  ]);

  const guardById = new Map((guards.data ?? []).map((g) => [g.id, g]));
  const onDutyAt = new Map<string, string>(); // guard → site they are checked in at
  for (const a of open.data ?? []) if (a.site_id) onDutyAt.set(a.guard_id, a.site_id);

  const now = nowMs();
  const graceBySite = new Map((sites.data ?? []).map((s) => [s.id, s.grace_minutes]));

  const allShifts: RosterShift[] = (shifts.data ?? []).map((s) => {
    const g = guardById.get(s.guard_id);
    const started = new Date(s.starts_at).getTime() + (graceBySite.get(s.site_id) ?? 10) * 60_000 < now;
    const running = new Date(s.ends_at).getTime() > now;
    return {
      shiftType: s.shift_type,
      replacing: s.replaces_shift ? (s.notes?.replace(/^Replacing /, "") ?? "a guard") : null,
      id: s.id,
      siteId: s.site_id,
      guardId: s.guard_id,
      guardName: g?.full_name ?? "A guard",
      guardCode: g?.employee_code ?? "",
      guardPhone: g?.phone ?? null,
      startsAt: s.starts_at,
      endsAt: s.ends_at,
      date: istDate(new Date(s.starts_at)),
      status: s.status,
      cover: !s.posting_id,
      // Supervisors do not check in from the app, so their shifts are never "not arrived".
      notArrived: g?.role !== "supervisor" && s.status === "scheduled" && started && running && onDutyAt.get(s.guard_id) !== s.site_id,
      upcoming: s.status === "scheduled" && new Date(s.starts_at).getTime() > now,
    };
  });

  const days = Array.from({ length: 7 }, (_, i) => istDay(i));

  const rows: RosterSite[] = (sites.data ?? []).map((s) => {
    const posted = (postings.data ?? [])
      .filter((p) => p.site_id === s.id)
      .map((p) => {
        const g = one(p.profiles as unknown as Person | null);
        return {
          postingId: p.id,
          guardId: p.guard_id,
          name: g?.full_name ?? "A guard",
          code: g?.employee_code ?? "",
          phone: g?.phone ?? null,
          starts: p.starts,
          ends: p.ends,
          days: p.days,
          dates: p.dates,
          breaks: readBreaks(p.breaks),
          onDuty: onDutyAt.get(p.guard_id) === s.id,
        };
      });
    const mine = allShifts.filter((x) => x.siteId === s.id);
    return {
      id: s.id,
      name: s.name,
      client: s.client_name,
      district: s.district,
      required: s.guards_required,
      posted,
      onDuty: [...onDutyAt.values()].filter((site) => site === s.id).length,
      notArrived: mine.filter((x) => x.notArrived).length,
      // Guards rostered that day, not shifts: a post with a break is two shifts, one guard.
      week: days.map((date) => ({ date, count: new Set(mine.filter((x) => x.date === date).map((x) => x.guardId)).size })),
    };
  });

  const postedGuards = new Set((postings.data ?? []).map((p) => p.guard_id));
  const guardList: RosterGuard[] = (guards.data ?? []).map((g) => {
    const p = (postings.data ?? []).find((x) => x.guard_id === g.id && !x.dates);
    const dated = (postings.data ?? []).filter((x) => x.guard_id === g.id && x.dates).length;
    return {
      id: g.id,
      name: g.full_name,
      code: g.employee_code,
      phone: g.phone,
      kind: g.role === "supervisor" ? "supervisor" : g.role === "field_officer" ? "field_officer" : g.role === "guard_reliever" ? "guard_reliever" : g.trade === "housekeeping" ? "housekeeping" : "guard",
      posting: p ? { siteId: p.site_id, starts: p.starts, ends: p.ends, days: p.days, breaks: readBreaks(p.breaks) } : null,
      dated,
    };
  });

  const off = (offRoster.data ?? []).map((a) => {
    const g = one(a.profiles as unknown as Person | null);
    return {
      id: a.id,
      guardId: a.guard_id,
      guardName: g?.full_name ?? "A guard",
      guardCode: g?.employee_code ?? "",
      guardPhone: g?.phone ?? null,
      siteName: one(a.sites as unknown as { name: string } | null)?.name ?? "a site",
      checkInAt: a.check_in_at ?? "",
    };
  });

  const needed = rows.reduce((n, r) => n + (r.required ?? 0), 0);
  const covered = rows.reduce((n, r) => n + Math.min(r.onDuty, r.required ?? r.onDuty), 0);
  const notArrived = allShifts.filter((s) => s.notArrived);
  const unposted = guardList.filter((g) => g.kind !== "supervisor" && !postedGuards.has(g.id)).length;

  return (
    <div className="space-y-6">
      <PageHeader title="Roster" />
      <div className="stagger grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4 max-lg:[&>:last-child:nth-child(odd)]:col-span-2">
        <StatCard
          label="Posts filled now"
          value={needed ? `${covered} / ${needed}` : "-"}
          hint={needed ? (covered >= needed ? "Every site is staffed" : `${needed - covered} short across sites`) : "Set how many each site needs"}
          icon={Users}
          tone={needed && covered < needed ? "amber" : "emerald"}
        />
        <StatCard
          label="Not arrived"
          value={String(notArrived.length)}
          hint={notArrived.length ? "Shift started, guard not checked in" : "Everyone rostered is in"}
          icon={UserRoundX}
          tone={notArrived.length ? "rose" : "slate"}
        />
        <StatCard
          label="Off-roster check-ins"
          value={String(off.length)}
          hint={off.length ? "Waiting for your approval" : "Nothing to approve"}
          icon={CircleHelp}
          tone={off.length ? "amber" : "slate"}
        />
        <StatCard
          label="Guards without a post"
          value={String(unposted)}
          hint={unposted ? "Available for cover" : "Everyone is posted"}
          icon={CalendarRange}
          tone="sky"
        />
      </div>
      <RosterWorkspace
        sites={rows}
        shifts={allShifts}
        guards={guardList}
        days={days}
        notArrived={notArrived}
        offRoster={off}
        canEdit={!session.impersonating}
      />
    </div>
  );
}
