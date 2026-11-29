import { AlertTriangle, MapPinOff, ShieldCheck, Smartphone } from "lucide-react";

import { PageHeader } from "@/components/console/page-header";
import { DevicesWorkspace, type DeviceRow, type FlaggedPunch } from "@/components/console/devices-workspace";
import { StatCard } from "@/components/console/stat-card";
import { requireRole } from "@/lib/auth";
import { roleChoice, type Role } from "@nbss/shared/identity";
import { supabaseServer } from "@/lib/supabase/server";


type Person = { full_name: string; employee_code: string; role: string; trade: string | null };
/** The request's clock, read once. */
function nowMs(): number {
  return Date.now();
}

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

/** Which phone each guard uses, so a guard cannot be checked in from someone else's. */
/** `siteId`: one site's workspace shows the phones of guards who work there. */
export async function DevicesView({ siteId }: { siteId?: string } = {}) {
  await requireRole("admin", "supervisor");
  const supabase = await supabaseServer();

  const [devices, flagged] = await Promise.all([
    supabase
      .from("guard_devices")
      .select("id, profile_id, device_id, platform, brand, model, os_version, app_version, status, battery, charging, location_permission, gps_enabled, battery_optimized, first_seen_at, last_seen_at, profiles!guard_devices_profile_id_fkey(full_name, employee_code, role, trade)")
      .order("last_seen_at", { ascending: false }),
    supabase
      .from("attendance")
      .select("id, guard_id, check_in_at, device_flag, device_id, profiles!attendance_guard_id_fkey(full_name), sites(name)")
      .not("device_flag", "is", null)
      .eq("status", "pending_review")
      .match(siteId ? { site_id: siteId } : {})
      .order("check_in_at", { ascending: false })
      .limit(100),
  ]);

  // At one site: the guards posted there or checked in there in the last 30 days.
  const here = siteId
    ? new Set(
        [
          ...((await supabase.from("site_postings").select("guard_id").eq("site_id", siteId).eq("active", true)).data ?? []),
          ...((await supabase.from("attendance").select("guard_id").eq("site_id", siteId).gte("check_in_at", new Date(nowMs() - 30 * 86_400_000).toISOString())).data ?? []),
        ].map((r) => r.guard_id),
      )
    : null;
  // Everyone's phones: guards and housekeepers, supervisors, field officers, the office
  // and clients alike (the role tabs above the table pick). At one site, its people.
  const all = (devices.data ?? []).filter((d) => !!one(d.profiles as unknown as Person | null) && (!here || here.has(d.profile_id)));
  const byDevice = new Map<string, string[]>();
  for (const d of all) {
    const name = one(d.profiles as unknown as Person | null)?.full_name ?? "A guard";
    byDevice.set(d.device_id, [...(byDevice.get(d.device_id) ?? []), name]);
  }

  // Who has checked in from each phone in the last 30 days, by its device id.
  const deviceIds = [...new Set(all.map((d) => d.device_id))];
  const { data: usedBy } = deviceIds.length
    ? await supabase
        .from("attendance")
        .select("guard_id, device_id, check_in_at, profiles!attendance_guard_id_fkey(full_name, employee_code)")
        .in("device_id", deviceIds)
        .gte("check_in_at", new Date(nowMs() - 30 * 86_400_000).toISOString())
        .order("check_in_at", { ascending: false })
    : { data: [] };

  const rows: DeviceRow[] = all.map((d) => {
    const p = one(d.profiles as unknown as Person | null);
    return {
      id: d.id,
      guardName: p?.full_name ?? "A guard",
      guardCode: p?.employee_code ?? "",
      profileId: d.profile_id,
      role: p ? roleChoice(p.role as Role, p.trade) : "guard",
      phone: [d.brand, d.model].filter(Boolean).join(" ") || "Unknown phone",
      system: [d.platform === "ios" ? "iPhone" : d.platform === "android" ? "Android" : d.platform === "web" ? "Browser" : d.platform, d.os_version].filter(Boolean).join(" "),
      appVersion: d.app_version,
      status: d.status as DeviceRow["status"],
      battery: d.battery,
      charging: d.charging,
      permission: d.location_permission,
      gps: d.gps_enabled,
      batteryOptimized: d.battery_optimized,
      lastSeenAt: d.last_seen_at,
      firstSeenAt: d.first_seen_at,
      sharedWith: (byDevice.get(d.device_id) ?? []).filter((n) => n !== p?.full_name),
      // Everyone who has signed in on this same phone, its owner first.
      people: (devices.data ?? [])
        .filter((x) => x.device_id === d.device_id)
        .map((x) => {
          const q = one(x.profiles as unknown as Person | null);
          return { id: x.profile_id, name: q?.full_name ?? "Someone", code: q?.employee_code ?? "", status: x.status, firstSeenAt: x.first_seen_at, lastSeenAt: x.last_seen_at, self: x.id === d.id };
        })
        .sort((a, b) => Number(b.self) - Number(a.self) || a.firstSeenAt.localeCompare(b.firstSeenAt)),
      checkIns: Object.values(
        (usedBy ?? [])
          .filter((a) => a.device_id === d.device_id)
          .reduce<Record<string, { id: string; name: string; code: string; count: number; lastAt: string }>>((acc, a) => {
            const q = one(a.profiles as unknown as { full_name: string; employee_code: string } | null);
            const cur = acc[a.guard_id] ?? { id: a.guard_id, name: q?.full_name ?? "Someone", code: q?.employee_code ?? "", count: 0, lastAt: a.check_in_at ?? "" };
            cur.count += 1;
            acc[a.guard_id] = cur;
            return acc;
          }, {}),
      ),
    };
  });

  const phoneOf = new Map(all.map((d) => [d.device_id, [d.brand, d.model].filter(Boolean).join(" ")]));
  const held: FlaggedPunch[] = (flagged.data ?? []).map((a) => ({
    id: a.id,
    guardName: one(a.profiles as unknown as { full_name: string } | null)?.full_name ?? "A guard",
    siteName: one(a.sites as unknown as { name: string } | null)?.name ?? "field duty",
    checkInAt: a.check_in_at ?? "",
    flag: a.device_flag ?? "",
    phone: a.device_id ? (phoneOf.get(a.device_id) ?? null) : null,
    // Whose phone it is: every other guard registered on the same device id.
    owners: a.device_id
      ? (devices.data ?? [])
          .filter((d) => d.device_id === a.device_id && d.profile_id !== a.guard_id)
          .map((d) => one(d.profiles as unknown as Person | null)?.full_name)
          .filter((n): n is string => !!n)
      : [],
  }));

  const pending = rows.filter((r) => r.status === "pending").length;
  const noBackground = rows.filter((r) => r.status === "approved" && (r.permission !== "always" || r.gps === false || r.batteryOptimized === true)).length;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Security management" title="Devices" />
      <div className="stagger grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4 max-lg:[&>:last-child:nth-child(odd)]:col-span-2">
        <StatCard label="Phones" value={String(rows.length)} hint="Registered by everyone who uses the app" icon={Smartphone} tone="sky" />
        <StatCard label="Waiting for approval" value={String(pending)} hint={pending ? "New or shared phones" : "Every phone is approved"} icon={ShieldCheck} tone={pending ? "amber" : "emerald"} />
        <StatCard label="Check-ins held" value={String(held.length)} hint={held.length ? "From a phone not approved for the guard" : "Nothing held"} icon={AlertTriangle} tone={held.length ? "rose" : "slate"} />
        <StatCard label="Tracking limited" value={String(noBackground)} hint={noBackground ? "Location or battery saver will stop tracking" : "All phones track in the background"} icon={MapPinOff} tone={noBackground ? "amber" : "emerald"} />
      </div>
      <DevicesWorkspace devices={rows} flagged={held} />
    </div>
  );
}
