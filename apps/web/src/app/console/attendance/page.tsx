import { isStaff } from "@nbss/shared/identity";
import type { Metadata } from "next";
import Link from "next/link";
import { CalendarCheck, X } from "lucide-react";

import {
  AttendanceWorkspace,
  type AttendanceRow,
} from "@/components/console/attendance-workspace";
import { PageHeader } from "@/components/console/page-header";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { AttendanceViews, ViewTabs, siteOptions } from "@/app/console/attendance/views";
import { SiteFilter } from "@/components/console/site-filter";
import { PeopleTabs } from "@/components/console/people-tabs";
import { narrowTo, peopleScope, readPeople, workerLabel } from "@/lib/people";

export const metadata: Metadata = { title: "Attendance" };
export const dynamic = "force-dynamic";

/**
 * One page for two audiences.
 *
 * A guard's row-level policy limits them to their own punches, so the same
 * query returns a personal history for them and the whole agency's for an
 * admin. No branch, and therefore no branch to get wrong — the only thing that
 * differs is the wording and whether the review controls are offered.
 */
export default async function AttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ site?: string; record?: string; view?: string; month?: string; date?: string; people?: string }>;
}) {
  const session = await requireSession();
  const supabase = await supabaseServer();

  const q = await searchParams;
  const siteId = q.site;
  // Staff read attendance four ways; a guard has their own list only.
  if (isStaff(session.profile.role) && q.view !== "punches") {
    return <AttendanceViews view={q.view} month={q.month} date={q.date} siteId={siteId} people={q.people} />;
  }

  let query = supabase
    .from("attendance")
    .select(
      "id, site_id, check_in_at, check_out_at, check_in_lat, check_in_lng, check_in_accuracy_m, check_in_distance_m, check_in_method, check_out_distance_m, check_out_method, worked_minutes, overtime_minutes, status, device_reported_at, ip, review_note, reviewed_at, profiles!attendance_guard_id_fkey(full_name, employee_code, trade, role), sites(name)",
    )
    .order("check_in_at", { ascending: false })
    .limit(1000);
  if (siteId) query = query.eq("site_id", siteId);
  // A guard reads only their own; a guard reliever also may read a site's while inside it (0088), so theirs is asked for by name.
  const mine = session.profile.role === "guard" || session.profile.role === "guard_reliever";
  if (session.profile.role === "guard_reliever") query = query.eq("guard_id", session.profile.id);
  const people = readPeople(q.people);
  if (!mine) query = narrowTo(query, await peopleScope(supabase, people));
  const [attendance, sites] = await Promise.all([query, mine ? Promise.resolve([]) : siteOptions(supabase, siteId)]);

  const rows: AttendanceRow[] = (attendance.data ?? []).map((r) => {
    const guard = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles;
    const place = Array.isArray(r.sites) ? r.sites[0] : r.sites;
    return {
      id: r.id,
      check_in_at: r.check_in_at,
      check_out_at: r.check_out_at,
      check_in_lat: r.check_in_lat,
      check_in_lng: r.check_in_lng,
      check_in_accuracy_m: r.check_in_accuracy_m,
      check_in_distance_m: r.check_in_distance_m,
      check_in_method: r.check_in_method,
      check_out_distance_m: r.check_out_distance_m,
      check_out_method: r.check_out_method,
      worked_minutes: r.worked_minutes,
      overtime_minutes: r.overtime_minutes,
      status: r.status,
      device_reported_at: r.device_reported_at,
      ip: r.ip,
      review_note: r.review_note,
      reviewed_at: r.reviewed_at,
      // A guard sees only their own rows, so repeating their name on each is noise.
      guard_name: mine ? null : (guard?.full_name ?? null),
      guard_code: guard?.employee_code ?? null,
      guard_role: mine ? null : workerLabel((guard as { trade?: string | null } | null)?.trade, (guard as { role?: string | null } | null)?.role),
      site_name: place?.name ?? null,
    };
  });

  const canReview =
    isStaff(session.profile.role) &&
    // An admin viewing as someone else must not be able to sign off attendance
    // in that person's name — the audit line would be true and the record
    // misleading.
    !session.impersonating;

  return (
    <div className="space-y-6">
      <PageHeader title={mine ? "My attendance" : "Attendance"} action={mine ? undefined : <PeopleTabs value={people} />} />
      {!mine && (
        <div className="flex flex-col items-center gap-3 lg:flex-row lg:justify-between">
          <ViewTabs view="punches" keep={`${siteId ? `&site=${siteId}` : ""}${people !== "all" ? `&people=${people}` : ""}`} />
          <SiteFilter sites={sites} value={siteId} />
        </div>
      )}

      <Panel
        tone="sky"
        title={
          mine
            ? "Every shift recorded for you"
            : siteId
              ? `Every punch at ${rows[0]?.site_name ?? "this site"}`
              : "Every punch, across all sites"
        }
        action={
          siteId ? (
            <Button asChild variant="ghost" size="sm">
              <Link href="/console/attendance">
                <X data-icon="inline-start" />
                All sites
              </Link>
            </Button>
          ) : undefined
        }
        icon={CalendarCheck}
        bodyClassName="p-3 sm:p-4"
      >
        <AttendanceWorkspace rows={rows} canReview={canReview} />
      </Panel>

      <p className="text-xs text-muted-foreground">
        Distance is how far from the site centre the person stood when they punched.
        It is stored on every punch, so a dispute months later has evidence rather
        than an argument.
      </p>
    </div>
  );
}
