"use server";

import { appVersionLabel } from "@nbss/shared/app-version";

import { requireProfile, requireRoleSession, type Role } from "@/lib/auth";
import { readBreaks, type Break } from "@/lib/roster";
import { supabaseServer } from "@/lib/supabase/server";
import { site as company } from "@/content/site";

/**
 * Everything the person popup shows, loaded when it opens rather than with the
 * table — a roster of two hundred never pays for profiles nobody clicks.
 *
 * Read on the signed-in person's own client, so RLS still decides: a
 * supervisor sees what a supervisor may see and nothing else.
 */
export type DayMark = { date: string; state: "present" | "late" | "absent" | "review" | "none" };

export type PersonPreview = {
  id: string;
  name: string;
  code: string;
  role: Role;
  trade: string;
  email: string | null;
  phone: string | null;
  active: boolean;
  joined: string | null;
  lastSeen: string | null;
  /** Their phone and the app on it, as it last reported in; null when no phone ever did. */
  device: { label: string; app: string | null } | null;
  guard?: {
    posting: { site: string; starts: string; ends: string; days: number[]; breaks: Break[] } | null;
    onDuty: { site: string; since: string } | null;
    days30: number;
    late30: number;
    hours30: number;
    lastPunch: string | null;
    strip: DayMark[];
  };
  client?: {
    sites: { name: string; district: string | null; active: boolean }[];
  };
};

function istDate(d: Date): string {
  return d.toLocaleDateString("en-CA", { timeZone: company.timeZone });
}

/** The person popup: staff only (a supervisor sees what RLS lets a supervisor see). */
export async function personPreview(id: string): Promise<PersonPreview | { error: string }> {
  await requireRoleSession("admin", "supervisor");
  return loadPerson(id);
}

/** The signed-in person's own card, for My profile: everyone may see themselves. */
export async function myProfilePreview(): Promise<PersonPreview | { error: string }> {
  const profile = await requireProfile();
  return loadPerson(profile.id);
}

/** What the card shows, read on the viewer's own session so RLS decides. */
async function loadPerson(id: string): Promise<PersonPreview | { error: string }> {
  const supabase = await supabaseServer();

  const { data: p } = await supabase
    .from("profiles")
    .select("id, full_name, employee_code, role, trade, email, phone, active, joined_at, created_at, last_seen_at")
    .eq("id", id)
    .maybeSingle();

  if (!p) return { error: "That person could not be found." };

  // The phone they used most recently, and the app version and build it runs.
  const { data: phone } = await supabase
    .from("guard_devices")
    .select("brand, model, app_version")
    .eq("profile_id", id)
    .order("last_seen_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const base: PersonPreview = {
    id: p.id,
    name: p.full_name,
    code: p.employee_code,
    role: p.role,
    trade: p.trade,
    email: p.email,
    phone: p.phone,
    active: p.active,
    joined: p.joined_at ?? p.created_at,
    lastSeen: p.last_seen_at,
    device: phone
      ? {
          label: [phone.brand, phone.model].filter(Boolean).join(" ") || "Unknown phone",
          // "1.5.0 · build 51"
          app: phone.app_version ? appVersionLabel(phone.app_version).replace(/^app /, "") : null,
        }
      : null,
  };

  if (p.role === "guard") {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const { data: rows } = await supabase
      .from("attendance")
      .select("check_in_at, check_out_at, worked_minutes, status, sites(name)")
      .eq("guard_id", id)
      .gte("check_in_at", since.toISOString())
      .order("check_in_at", { ascending: false })
      .limit(200);

    const { data: post } = await supabase
      .from("site_postings")
      .select("starts, ends, days, breaks, sites(name)")
      .eq("guard_id", id)
      .eq("active", true)
      .is("dates", null)
      .maybeSingle();

    const list = rows ?? [];
    const open = list.find((r) => r.check_in_at && !r.check_out_at);
    const worked = list.filter((r) => r.status === "present" || r.status === "late");

    const byDay = new Map<string, DayMark["state"]>();
    for (const r of list) {
      if (!r.check_in_at) continue;
      const day = istDate(new Date(r.check_in_at));
      const state: DayMark["state"] =
        r.status === "present" ? "present" : r.status === "late" ? "late" : r.status === "absent" || r.status === "rejected" ? "absent" : "review";
      // A good punch outranks a bad one on the same day.
      if (!byDay.has(day) || state === "present") byDay.set(day, state);
    }
    const strip: DayMark[] = Array.from({ length: 14 }, (_, i) => {
      const d = istDate(new Date(Date.now() - (13 - i) * 86_400_000));
      return { date: d, state: byDay.get(d) ?? "none" };
    });

    base.guard = {
      posting: post
        ? {
            site: (post.sites as unknown as { name: string } | null)?.name ?? "A site",
            starts: post.starts,
            ends: post.ends,
            days: post.days,
            breaks: readBreaks(post.breaks),
          }
        : null,
      onDuty: open
        ? { site: (open.sites as unknown as { name: string } | null)?.name ?? "Field duty", since: open.check_in_at! }
        : null,
      days30: new Set(worked.map((r) => istDate(new Date(r.check_in_at!)))).size,
      // Days, not punches: two late check-ins on one day are one late day.
      late30: new Set(list.filter((r) => r.status === "late" && r.check_in_at).map((r) => istDate(new Date(r.check_in_at!)))).size,
      hours30: Math.round(worked.reduce((sum, r) => sum + (r.worked_minutes ?? 0), 0) / 60),
      lastPunch: list[0]?.check_in_at ?? null,
      strip,
    };
  }

  if (p.role === "client") {
    const { data: sites } = await supabase
      .from("sites")
      .select("name, district, active")
      .eq("client_id", id)
      .order("name");
    base.client = { sites: sites ?? [] };
  }

  return base;
}
