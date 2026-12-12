import type { Metadata } from "next";
import { Footprints } from "lucide-react";

import { PageHeader } from "@/components/console/page-header";
import { Panel } from "@/components/ui/panel";
import { SiteVisitsTable, type SiteVisitRow } from "@/components/console/site-visits-table";
import { requireRoleSession } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Site Visits" };
export const dynamic = "force-dynamic";

export default async function SiteVisitsPage() {
  await requireRoleSession("admin", "field_officer");
  const supabase = await supabaseServer();

  const { data } = await supabase
    .from("site_visits")
    .select("id, guard_id, site_id, attendance_id, entered_at, exited_at, enter_lat, enter_lng, exit_lat, exit_lng, pings_inside, profiles!site_visits_guard_id_fkey(full_name, employee_code, role), sites!site_visits_site_id_fkey(name)")
    .order("entered_at", { ascending: false })
    .limit(1000);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- site_visits has no generated types yet
  const rows: SiteVisitRow[] = (data ?? []).map((r: Record<string, any>) => {
    const guard = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles;
    const site = Array.isArray(r.sites) ? r.sites[0] : r.sites;
    return {
      id: r.id,
      guardName: guard?.full_name ?? "Unknown",
      guardCode: guard?.employee_code ?? "",
      guardRole: guard?.role ?? "",
      siteName: site?.name ?? "Unknown site",
      enteredAt: r.entered_at,
      exitedAt: r.exited_at,
      enterLat: r.enter_lat,
      enterLng: r.enter_lng,
      exitLat: r.exit_lat,
      exitLng: r.exit_lng,
      pingsInside: r.pings_inside,
    };
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Site Visits" />

      <Panel
        tone="sky"
        title="Automatic site tracking for field staff"
        icon={Footprints}
        bodyClassName="p-3 sm:p-4"
      >
        <SiteVisitsTable rows={rows} />
      </Panel>

      <p className="text-xs text-muted-foreground">
        Site visits are recorded automatically when a field officer or guard
        reliever&apos;s GPS enters a site&apos;s geofence. No manual check-in is
        needed. The ping count shows how many location updates were received while
        the person was inside the site.
      </p>
    </div>
  );
}
