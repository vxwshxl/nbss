import { fetchAll } from "@nbss/shared/paging";
import { isAdmin, roleLabel } from "@nbss/shared/identity";
import type { Metadata } from "next";

import { PageHeader } from "@/components/console/page-header";
import { SiteForm } from "@/components/console/site-form";
import type { MapFieldPin } from "@/components/console/site-map";
import { SitesWorkspace, type SiteRow } from "@/components/console/sites-workspace";
import { requireRoleSession } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { toRing } from "@/lib/fence";

export const metadata: Metadata = { title: "Sites" };
export const dynamic = "force-dynamic";

export default async function SitesPage() {
  const session = await requireRoleSession("admin", "supervisor");
  const supabase = await supabaseServer();

  const [sites, live, shifts, pinRows] = await Promise.all([
    supabase
      .from("sites")
      .select(
        "id, name, client_name, address, district, lat, lng, geofence_radius_m, max_accuracy_m, polygon, shift_start, shift_end, grace_minutes, standard_shift_minutes, active, sos_enabled, sos_siren, created_at",
      )
      .order("name"),
    // Who is standing in each fence right now. An open punch — checked in, not
    // yet checked out — is the only honest definition of "on duty".
    supabase.from("attendance").select("site_id").is("check_out_at", null),
    // Who is rostered there at all, so an empty site reads as "nobody is here
    // yet" rather than "nobody works here".
    fetchAll(
      supabase
        .from("shifts")
        .select("site_id, guard_id")
        .in("status", ["scheduled", "in_progress"])
    ),
    // Locations sent from the field (0073), newest first.
    supabase
      .from("location_pins")
      .select("id, lat, lng, accuracy_m, note, captured_at, site_id, sent_by, sender:profiles!location_pins_sent_by_fkey(full_name, role, trade), site:sites(name)")
      .order("created_at", { ascending: false })
      .limit(200),
  ]);

  type Sender = { full_name: string; role: string; trade: string | null };
  const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
  const pins: MapFieldPin[] = (pinRows.data ?? []).map((p) => {
    const sender = one(p.sender as unknown as Sender | null);
    const site = one(p.site as unknown as { name: string } | null);
    return {
      id: p.id,
      lat: p.lat,
      lng: p.lng,
      accuracy: p.accuracy_m,
      note: p.note,
      senderId: p.sent_by,
      senderName: sender?.full_name ?? "Someone",
      senderRole: sender ? roleLabel(sender.role as never, sender.trade) : "Staff",
      capturedAt: p.captured_at,
      siteName: site?.name ?? null,
    };
  });

  const onDutyBySite = new Map<string, number>();
  for (const row of live.data ?? []) {
    if (!row.site_id) continue; // a field officer's check-in has no site
    onDutyBySite.set(row.site_id, (onDutyBySite.get(row.site_id) ?? 0) + 1);
  }

  // Distinct guards per site: one guard with four shifts at a gate is one
  // person assigned to it, not four.
  const assignedBySite = new Map<string, Set<string>>();
  for (const row of shifts.data ?? []) {
    const set = assignedBySite.get(row.site_id) ?? new Set<string>();
    set.add(row.guard_id);
    assignedBySite.set(row.site_id, set);
  }

  const rows: SiteRow[] = (sites.data ?? []).map((s) => ({
    id: s.id,
    name: s.name,
    client_name: s.client_name,
    address: s.address,
    district: s.district,
    lat: s.lat,
    lng: s.lng,
    geofence_radius_m: s.geofence_radius_m,
    max_accuracy_m: s.max_accuracy_m,
    ring: toRing(s.polygon),
    shift_start: s.shift_start,
    shift_end: s.shift_end,
    grace_minutes: s.grace_minutes,
    standard_shift_minutes: s.standard_shift_minutes,
    active: s.active,
    sos_enabled: s.sos_enabled,
    sos_siren: s.sos_siren,
    created_at: s.created_at,
    onDuty: onDutyBySite.get(s.id) ?? 0,
    assigned: assignedBySite.get(s.id)?.size ?? 0,
  }));

  // An admin viewing as someone else must not be able to move a fence in that
  // person's name — so the controls go, not just the label on them.
  const canManage = isAdmin(session.profile.role) && !session.impersonating;

  return (
    <div className="space-y-4">
      <PageHeader title="Sites &amp; geofences" action={canManage ? <SiteForm /> : undefined} />

      <SitesWorkspace rows={rows} pins={pins} canManage={canManage} canReview={!session.impersonating} />

    </div>
  );
}
