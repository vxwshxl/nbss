import { isTestApp, parseAppVersion } from "@nbss/shared/app-version";
import type { Metadata } from "next";
import { Smartphone } from "lucide-react";

import { AppReleaseEditor } from "@/components/console/app-release-form";
import { PhonesByBuild, type BuildGroup } from "@/components/console/phones-by-build";
import { PageHeader } from "@/components/console/page-header";
import { Panel } from "@/components/ui/panel";
import { requireRole } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "App updates" };
export const dynamic = "force-dynamic";

/**
 * "1.0.0 (25)" → { version: "1.0.0", build: 25 }. Apps from before build 24 send only
 * "1.0.0". Expo Go and the simulators are developers' test apps, not real phones.
 */
function parse(appVersion: string | null): { version: string | null; build: number | null; test: boolean } {
  const { version, build } = parseAppVersion(appVersion);
  return { version, build, test: isTestApp(appVersion) };
}

/** The request's clock, read once. */
function thirtyDaysAgo(): string {
  return new Date(Date.now() - 30 * 86_400_000).toISOString();
}

type Person = { full_name: string; phone: string | null; employee_code: string; role: string; active: boolean; is_test: boolean | null };
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

/**
 * Tells the app a newer build is out. Whatever is published here, a phone on a
 * lower build number shows a full-screen "Update available" page with a button
 * to the Play Store, at launch and whenever it comes back to the front.
 */
export default async function AppUpdatesPage() {
  await requireRole("admin");
  const admin = supabaseAdmin();

  const since = thirtyDaysAgo();
  const [{ data: release }, { data: phones }] = await Promise.all([
    admin.from("app_release").select("version_code, version_name, store_url, notes, updated_at").eq("id", 1).maybeSingle(),
    admin
      .from("guard_devices")
      .select("id, profile_id, app_version, brand, model, last_seen_at, profiles!guard_devices_profile_id_fkey(full_name, phone, employee_code, role, active, is_test)")
      .gte("last_seen_at", since)
      .order("last_seen_at", { ascending: false }),
  ]);

  const current = release ?? { version_code: 0, version_name: null, store_url: null, notes: null, updated_at: null };

  // Every account's real phones: in the last 30 days, of active people, not developers,
  // test or load-test accounts, or developer test apps.
  const used = (phones ?? [])
    .map((d) => ({ d, p: one(d.profiles as unknown as Person | null), v: parse(d.app_version) }))
    .filter(({ p, v }) => p && p.active && p.role !== "developer" && !p.is_test && !/^(TEST|LOAD|E2F)-/.test(p.employee_code) && !v.test);

  // One row per person, at the newest build they used: someone already on the latest build
  // is not also listed under an older one because of a second phone or an old install. On a
  // tie, the phone seen last (the rows come newest first).
  const best = new Map<string, (typeof used)[number]>();
  for (const row of used) {
    const prev = best.get(row.d.profile_id);
    if (!prev || (row.v.build ?? -1) > (prev.v.build ?? -1)) best.set(row.d.profile_id, row);
  }
  const real = [...best.values()];

  const groups = new Map<string, BuildGroup>();
  for (const { d, p, v } of real) {
    const key = v.build == null ? "old" : String(v.build);
    // Apps from before build 24 report only their version, so they are counted together.
    const label = v.build == null ? "Build 23 or older" : `Build ${v.build}`;
    const g = groups.get(key) ?? { key, label, build: v.build, version: v.version, people: [] };
    g.people.push({ id: d.profile_id, name: p!.full_name, phone: p!.phone, device: [d.brand, d.model].filter(Boolean).join(" ") || "Unknown phone", seen: d.last_seen_at });
    groups.set(key, g);
  }
  for (const g of groups.values()) g.people.sort((a, b) => a.name.localeCompare(b.name));
  const list = [...groups.values()].sort((a, b) => (b.build ?? -1) - (a.build ?? -1));
  const latestBuild = list.find((g) => g.build != null)?.build ?? null;
  const behind = current.version_code > 0 ? real.filter(({ v }) => v.build == null || v.build < current.version_code).length : 0;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Administration" title="App updates" />

      <AppReleaseEditor release={current} latestBuild={latestBuild} />

      <Panel tone="slate" title="Phones" icon={Smartphone}>
        <p className="mb-4 text-sm text-muted-foreground">
          {real.length} people used the app in the last 30 days, each shown once at the newest build they run
          {current.version_code > 0 ? (
            <>
              . <span className="font-semibold text-foreground">{behind}</span> are below build {current.version_code} and see the update screen.
            </>
          ) : (
            "."
          )}{" "}
          Developers, test accounts and test apps are left out. Pick a build to see who is on it.
        </p>
        <PhonesByBuild groups={list} required={current.version_code} />
      </Panel>
    </div>
  );
}
