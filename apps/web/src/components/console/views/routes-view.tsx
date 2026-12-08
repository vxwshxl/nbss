
import { toRing } from "@nbss/shared/geo";

import { PageHeader } from "@/components/console/page-header";
import { PeriodSwitch } from "@/components/console/period-switch";
import { RouteHistory, type RouteShift } from "@/components/tracking/route-history";
import { requireRole } from "@/lib/auth";
import { istToday, periodBounds, readPeriod } from "@/lib/period";
import type { LivePosition } from "@nbss/shared/realtime";
import { supabaseServer } from "@/lib/supabase/server";

/** The small role label beside a name in the guard picker; blank for a plain guard. */
function roleHint(role: string | null, trade: string | null): string | undefined {
  if (role === "field_officer") return "Field officer";
  if (role === "guard_reliever") return "Guard reliever";
  if (role === "supervisor") return "Supervisor";
  if (trade === "housekeeping") return "Housekeeper";
  return undefined;
}


type Person = { full_name: string; employee_code: string; phone: string | null; role: string | null; trade: string | null };
type SiteRow = { name: string; lat: number; lng: number; geofence_radius_m: number; polygon: unknown; shift_start: string | null; shift_end: string | null };
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

const SELECT =
  "id, guard_id, site_id, device_id, check_in_at, check_out_at, worked_minutes, status, device_flag, reviewed_at, profiles!attendance_guard_id_fkey(full_name, employee_code, phone, role, trade), sites(name, lat, lng, geofence_radius_m, polygon, shift_start, shift_end), shifts!attendance_shift_id_fkey(starts_at, ends_at)";

/**
 * Every shift's path, from check-in to check-out, for a day, a month or a year
 * (`?period=day|month|year&at=…`, today by default). `?attendance=` opens one
 * (Live tracking links here) on its own day; `?guard=` and `?site=` narrow the
 * list. An old `?date=YYYY-MM-DD` link still opens that day.
 */
export async function RoutesView({
  searchParams,
  siteId,
}: {
  searchParams: Promise<{ attendance?: string; guard?: string; date?: string; site?: string; period?: string; at?: string }>;
  /** One site's workspace shows only that site's shifts. */
  siteId?: string;
}) {
  await requireRole("admin", "supervisor");
  const { attendance, guard, date: asked, site, period: askedPeriod, at: askedAt } = await searchParams;
  // A site's own workspace is fixed to it; otherwise the page's site picker.
  const onlySite = siteId ?? (site && /^[0-9a-f-]{36}$/i.test(site) ? site : undefined);
  const supabase = await supabaseServer();
  const today = istToday();

  // A shift opened by link, read first: with no period asked for, the page opens on its day.
  const picked = attendance && /^[0-9a-f-]{36}$/i.test(attendance)
    ? await supabase.from("attendance").select(SELECT).eq("id", attendance).maybeSingle()
    : { data: null };
  const pickedDay = picked.data?.check_in_at ? new Date(picked.data.check_in_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : undefined;
  const legacyDay = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : undefined;
  const { period, at } = readPeriod(
    askedPeriod ? { period: askedPeriod, at: askedAt } : legacyDay ? { period: "day", at: legacyDay } : pickedDay ? { period: "day", at: pickedDay } : {},
    today,
  );
  const { from, to } = periodBounds(period, at);

  let q = supabase
    .from("attendance")
    .select(SELECT)
    .not("check_in_at", "is", null)
    .gte("check_in_at", from.toISOString())
    .lt("check_in_at", to.toISOString())
    .order("check_in_at", { ascending: false })
    // A month or a year is many shifts; the map draws the first eighty, the list all of these.
    .limit(period === "day" ? 300 : 1000);
  if (guard) q = q.eq("guard_id", guard);
  if (onlySite) q = q.eq("site_id", onlySite);

  const [rows, guards, sites] = await Promise.all([
    q,
    supabase.from("profiles").select("id, full_name, role, trade").in("role", ["guard", "guard_reliever", "supervisor", "field_officer"]).order("full_name"),
    supabase.from("sites").select("id, name").eq("active", true).order("name"),
  ]);

  const list = [...(rows.data ?? [])];
  if (picked.data && !list.some((r) => r.id === picked.data!.id)) list.unshift(picked.data);

  // The phone each punch came from, for the summary; and, for shifts still open, what it says now.
  const guardIds = [...new Set(list.map((a) => a.guard_id))];
  const openGuards = [...new Set(list.filter((a) => !a.check_out_at).map((a) => a.guard_id))];
  const [{ data: phones }, { data: positionRows }] = await Promise.all([
    guardIds.length
      ? supabase.from("guard_devices").select("profile_id, device_id, brand, model, app_version").in("profile_id", guardIds).order("last_seen_at", { ascending: false })
      : Promise.resolve({ data: [] }),
    openGuards.length ? supabase.from("guard_positions").select("*").in("guard_id", openGuards) : Promise.resolve({ data: [] }),
  ]);
  const positions = new Map(((positionRows ?? []) as unknown as LivePosition[]).map((p) => [p.guard_id, p]));

  const shifts: RouteShift[] = list.map((a) => {
      const p = one(a.profiles as unknown as Person | null);
      const s = one(a.sites as unknown as SiteRow | null);
      const shift = one(a.shifts as unknown as { starts_at: string; ends_at: string } | null);
      const d =
        (phones ?? []).find((x) => x.profile_id === a.guard_id && x.device_id === a.device_id) ??
        (phones ?? []).find((x) => x.profile_id === a.guard_id) ??
        null;
      return {
        attendanceId: a.id,
        guardId: a.guard_id,
        guardName: p?.full_name ?? "A guard",
        role: p?.role ?? null,
        trade: p?.trade ?? null,
        guardCode: p?.employee_code ?? "",
        phone: p?.phone ?? null,
        siteId: a.site_id,
        siteName: a.site_id ? (s?.name ?? "A site") : "Field duty",
        // The rostered shift this punch answered, else the site's daily window.
        duty: shift
          ? { kind: "shift" as const, start: shift.starts_at, end: shift.ends_at }
          : s?.shift_start && s.shift_end
            ? { kind: "site" as const, start: s.shift_start, end: s.shift_end }
            : null,
        device: d ? { label: [d.brand, d.model].filter(Boolean).join(" ") || "Unknown phone", appVersion: d.app_version } : null,
        // Field duty has no site, so no fence to draw.
        site: s
          ? {
              name: s.name ?? "",
              lat: s.lat ?? 0,
              lng: s.lng ?? 0,
              radiusM: s.geofence_radius_m ?? 150,
              ring: (toRing(s.polygon) as [number, number][] | null) ?? null,
            }
          : null,
        checkInAt: a.check_in_at!,
        checkOutAt: a.check_out_at,
        workedMinutes: a.worked_minutes,
        position: a.check_out_at ? null : (positions.get(a.guard_id) ?? null),
        status: a.status,
        // Accepted by a supervisor: no longer flagged on the list.
        deviceFlag: a.reviewed_at ? null : a.device_flag,
      };
    });

  return (
    <div className="space-y-4">
      {/* Daily / Monthly / Yearly on the title's line, so the list and the map get the height. */}
      <PageHeader
        title="Route history"
        action={<PeriodSwitch period={period} at={at} today={today} inHeader marks={{ kind: "attendance", guard: guard ?? null, site: onlySite ?? null }} />}
      />
      <RouteHistory
        shifts={shifts}
        guards={(guards.data ?? []).map((g) => ({ id: g.id, name: g.full_name, hint: roleHint(g.role, g.trade) }))}
        sites={siteId ? [] : (sites.data ?? [])}
        period={{ period, at, today }}
        initial={{ attendance: attendance ?? null, guard: guard ?? null, site: onlySite ?? null }}
      />
    </div>
  );
}
