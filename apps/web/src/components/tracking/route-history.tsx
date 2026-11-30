"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Map as MapIcon, MapPinOff, Pause, Phone, Play, Radar, Search, Smartphone, TriangleAlert, X } from "lucide-react";

import { PersonPreviewDialog } from "@/components/console/person-preview";
import { DpImg, useDpLookup } from "@/components/dp";
import { ALL_SITES, DutyLine, RouteStats, RouteTimeline, SiteFilter, WakeButton, routeEvents, useShiftSos, type Duty } from "@/components/tracking/route-panel";
import { focusLiveGuard } from "@/components/tracking/live-handoff";
import { ROUTE_HUES, RoutesOverview } from "@/components/tracking/routes-overview";
import { TrailMap, type TrailSite } from "@/components/tracking/trail-map";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { EVENTS, siteChannel, type LivePosition, type PositionBatch } from "@nbss/shared/realtime";
import {
  STATE_CHIP,
  STATE_LABEL,
  appLabel,
  duration,
  guardState,
  istClock,
  istClockSeconds,
  toPoints,
  trailStats,
  type GuardState,
  type TrailPoint,
  type TrailTuple,
} from "@/lib/tracking";
import { periodPhrase, type Period } from "@/lib/period";
import { initials } from "@/lib/ui/initials";
import { cn, matchesSearch } from "@/lib/utils";

export type RouteShift = {
  attendanceId: string;
  guardId: string;
  guardName: string;
  guardCode: string;
  role: string | null;
  trade: string | null;
  phone: string | null;
  /** Null for a field officer, who checks in from anywhere. */
  siteId: string | null;
  siteName: string;
  site: TrailSite | null;
  duty: Duty;
  device: { label: string; appVersion: string | null } | null;
  checkInAt: string;
  checkOutAt: string | null;
  workedMinutes: number | null;
  /** The phone's latest report while the shift is open: inside, outside, no signal. */
  position: LivePosition | null;
  status: string;
  deviceFlag: string | null;
};

type RoleKey = "field_officer" | "supervisor" | "guard_reliever" | "guard" | "housekeeping";

/** Which of the four people chips a route's owner belongs under. */
function roleKey(role: string | null, trade: string | null): RoleKey {
  if (role === "field_officer") return "field_officer";
  if (role === "supervisor") return "supervisor";
  if (role === "guard_reliever") return "guard_reliever";
  if (trade === "housekeeping") return "housekeeping";
  return "guard";
}

const ROLE_FILTERS: { role: RoleKey; label: string }[] = [
  { role: "field_officer", label: "Field Officer" },
  { role: "supervisor", label: "Supervisor" },
  { role: "guard_reliever", label: "Guard Reliever" },
  { role: "guard", label: "Guard" },
  { role: "housekeeping", label: "Housekeeper" },
];

/** One filter pill, highlighted when active. */
function RoleChip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "press rounded-full px-3 py-1 text-xs font-semibold ring-1 transition-colors",
        active ? "bg-foreground text-background ring-foreground" : "bg-card text-muted-foreground ring-border hover:text-foreground",
      )}
    >
      {label} <span className="tabular-nums opacity-70">{count}</span>
    </button>
  );
}

const SPEEDS = [30, 120, 600] as const;
/** Radix Select cannot hold an empty value, so "every guard" is this. */
const ALL = "all";
const FILTER = "h-9 w-full rounded-full border-0 bg-muted/70 px-3 ring-1 ring-border/60";

/**
 * Route history: pick a shift and see the whole path from check-in to
 * check-out, then play it back. Built for the question a client or a dispute
 * actually asks — "where was he at 2:40?" — so the timeline lists the moments
 * that matter (left the fence, came back, stopped, the phone went quiet) and
 * each one moves the map there.
 */
export function RouteHistory({
  shifts,
  guards,
  sites,
  period,
  initial,
}: {
  shifts: RouteShift[];
  guards: { id: string; name: string; hint?: string }[];
  /** For the site picker; empty inside one site's own workspace. */
  sites: { id: string; name: string }[];
  /** The day, month or year shown (Daily / Monthly / Yearly, beside the page title). */
  period: { period: Period; at: string; today: string };
  initial: { attendance: string | null; guard: string | null; site: string | null };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // Nothing is open until a shift is picked (or one is sent here, from Live tracking or
  // the dashboard): the page starts on every route of the day, on one map.
  const [selected, setSelected] = useState<string | null>(initial.attendance ?? null);
  const [loaded, setLoaded] = useState<{ id: string; points: TrailPoint[] } | null>(null);
  const [head, setHead] = useState(0);
  const [playing, setPlaying] = useState(false);
  // The playback time, every frame, for the map to glide the head by (TrailMap).
  const clockRef = useRef<number | null>(null);
  // Read by the live refresh without restarting it.
  const headRef = useRef(0);
  const playingRef = useRef(false);
  const lengthRef = useRef(0);
  useEffect(() => {
    headRef.current = head;
    playingRef.current = playing;
  }, [head, playing]);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(120);
  // The guard's full profile, from their name on the summary.
  const [profileId, setProfileId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [pan, setPan] = useState<{ lat: number; lng: number; key: string } | null>(null);

  const shift = shifts.find((s) => s.attendanceId === selected) ?? null;
  const dpOf = useDpLookup();
  // The overview's colours follow the list's order, so a row and its path match.
  const hueOf = (id: string) => ROUTE_HUES[Math.max(0, shifts.findIndex((s) => s.attendanceId === id)) % ROUTE_HUES.length]!;
  const overview = useMemo(
    () => shifts.slice(0, 80).map((s) => ({ attendanceId: s.attendanceId, guardName: s.guardName, photo: dpOf(s.guardId), siteId: s.siteId, site: s.site, open: !s.checkOutAt })),
    [shifts, dpOf],
  );
  // Memoised: the map redraws its head whenever this changes.
  const who = useMemo(
    () => (shift ? { initials: initials(shift.guardName), label: shift.guardName.split(" ")[0] ?? shift.guardName, photo: dpOf(shift.guardId) } : null),
    [shift, dpOf],
  );

  // What each open shift's phone has said since the page was drawn, over the server's.
  const [heard, setHeard] = useState<Record<string, LivePosition>>({});
  const position = (s: RouteShift) => {
    const h = heard[s.guardId];
    return h && (!s.position || h.recorded_at >= s.position.recorded_at) ? { ...s.position, ...h } : s.position;
  };
  const anyOpen = shifts.some((s) => !s.checkOutAt);
  useEffect(() => {
    if (!anyOpen) return;
    const supabase = supabaseBrowser();
    const reread = setInterval(async () => {
      const { data } = await supabase.from("guard_positions").select("*");
      if (data) setHeard(Object.fromEntries((data as unknown as LivePosition[]).map((p) => [p.guard_id, p])));
    }, 60_000);
    return () => clearInterval(reread);
  }, [anyOpen]);

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    void supabaseBrowser()
      .rpc("guard_trail", { p_attendance_id: selected })
      .then(({ data }) => {
        if (cancelled) return;
        const pts = toPoints((data as { points?: TrailTuple[] } | null)?.points);
        setLoaded({ id: selected, points: pts });
        setHead(Math.max(0, pts.length - 1));
      });
    return () => {
      cancelled = true;
    };
  }, [selected]);

  // Live while the shift is open: the guard's new positions join the route as they
  // arrive (the shift's site channel says when, and a slow poll backs it up), as on Live
  // tracking. The head follows the latest point only if it was already there, so
  // someone replaying an earlier stretch is not pulled away from it.
  const liveId = shift && !shift.checkOutAt ? shift.attendanceId : null;
  const liveGuard = shift?.guardId ?? null;
  // The site's own channel, not live-map: it carries this guard's positions, and a
  // supervisor may open it where live-map is the office's alone (0077).
  const liveSite = liveId ? (shift?.siteId ?? null) : null;
  useEffect(() => {
    if (!liveId || !liveGuard || !liveSite) return;
    const supabase = supabaseBrowser();
    let cancelled = false;
    let last = 0;
    const refetch = async () => {
      if (Date.now() - last < 4_000) return;
      last = Date.now();
      const { data } = await supabase.rpc("guard_trail", { p_attendance_id: liveId });
      if (cancelled) return;
      const pts = toPoints((data as { points?: TrailTuple[] } | null)?.points);
      const wasAtEnd = headRef.current >= lengthRef.current - 1;
      setLoaded({ id: liveId, points: pts });
      if (wasAtEnd && !playingRef.current) setHead(Math.max(0, pts.length - 1));
    };
    const channel = supabase
      .channel(siteChannel(liveSite), { config: { private: true } })
      .on("broadcast", { event: EVENTS.positions }, ({ payload }) => {
        const batch = (payload as PositionBatch).positions ?? [];
        setHeard((cur) => {
          const next = { ...cur };
          for (const p of batch) next[p.guard_id] = { ...next[p.guard_id], ...p };
          return next;
        });
        if (batch.some((p) => p.guard_id === liveGuard)) void refetch();
      });
    void supabase.auth.getSession().then(async ({ data }) => {
      if (cancelled) return;
      if (data.session?.access_token) await supabase.realtime.setAuth(data.session.access_token);
      channel.subscribe();
    });
    const poll = setInterval(() => void refetch(), 30_000);
    return () => {
      cancelled = true;
      clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [liveId, liveGuard, liveSite]);

  // The route on screen belongs to the selected shift, or there is none yet.
  const loading = !!selected && loaded?.id !== selected;
  const points = useMemo(() => (loaded && loaded.id === selected ? loaded.points : []), [loaded, selected]);
  useEffect(() => {
    lengthRef.current = points.length;
  }, [points]);

  // Playback: the head walks the trail in shift time, `speed` times real time.
  useEffect(() => {
    if (!playing || points.length < 2) return;
    let last = performance.now();
    let clock = points[head]?.at ?? points[0]!.at;
    let raf = 0;
    const tick = (t: number) => {
      clock += (t - last) * speed;
      last = t;
      clockRef.current = clock;
      let i = head;
      while (i < points.length - 1 && points[i + 1]!.at <= clock) i++;
      // A signal gap (no points for minutes) is skipped, not crawled across in a straight line.
      const next = points[i + 1];
      if (next && next.at - points[i]!.at > 3 * 60_000 && clock < next.at - 1_000) clock = next.at - 1_000;
      if (i !== head) setHead(i);
      if (i >= points.length - 1) {
        setPlaying(false);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // The loop owns the head while playing; restarting it on every step would reset the clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, speed, points]);

  const stats = useMemo(() => (points.length > 1 ? trailStats(points) : null), [points]);

  // The SOS this guard raised during the shift, and the moments that matter (shared with Live tracking).
  const sos = useShiftSos(shift ? { attendanceId: shift.attendanceId, guardId: shift.guardId, from: shift.checkInAt, to: shift.checkOutAt } : null);
  const events = useMemo(() => routeEvents(points, stats, sos), [points, stats, sos]);
  // A clock for the duty line while the shift is open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  function setFilter(key: "guard" | "site", value: string) {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("attendance");
    router.replace(`${pathname}?${next}`);
  }

  const q = query.trim().toLowerCase();
  const byRole = roleFilter === "all" ? shifts : shifts.filter((s) => roleKey(s.role, s.trade) === roleFilter);
  // Default order: open shifts first, worst state on top (SOS, then outside, inside, no
  // signal), then the closed shifts by most recent. A search keeps the same order.
  const stateRank: Record<string, number> = { sos: 0, outside: 1, inside: 2, stale: 3, offline: 4, waiting: 5 };
  const listed = (q ? byRole.filter((s) => matchesSearch(q, s)) : byRole).slice().sort((a, b) => {
    const ao = a.checkOutAt ? 1 : 0;
    const bo = b.checkOutAt ? 1 : 0;
    if (ao !== bo) return ao - bo;
    if (!a.checkOutAt && !b.checkOutAt) {
      const d = (stateRank[guardState(position(a), false, now)] ?? 9) - (stateRank[guardState(position(b), false, now)] ?? 9);
      if (d !== 0) return d;
    }
    return new Date(b.checkInAt).getTime() - new Date(a.checkInAt).getTime();
  });
  // A role chip shows only when someone of that role has a route in view.
  const roleCounts = shifts.reduce<Record<string, number>>((m, s) => ((m[roleKey(s.role, s.trade)] = (m[roleKey(s.role, s.trade)] ?? 0) + 1), m), {});
  const at = points[head];

  return (
    // The list and the map until a shift is picked; then its details take a third column
    // and the map gives up the room, as on Live tracking.
    <div className={cn("grid gap-4", shift ? "xl:grid-cols-[320px_minmax(0,1fr)_320px]" : "xl:grid-cols-[320px_minmax(0,1fr)]")}>
      {/* Shifts */}
      {/* Below the map and summary on anything narrower than a wide desk, in its own
          scroll: with two hundred guards the list is long, and the map is what you came for. */}
      <aside className="order-3 flex max-h-[65vh] min-h-0 flex-col overflow-hidden rounded-2xl border border-app-line bg-card xl:order-1 xl:h-[calc(100dvh-190px)] xl:max-h-none">
        <div className="grid grid-cols-2 gap-2 border-b border-app-line-soft p-3">
          <Select value={initial.guard ?? ALL} onValueChange={(v) => setFilter("guard", v === ALL ? "" : v)}>
            <SelectTrigger aria-label="Guard" className={FILTER}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" align="start" searchPlaceholder="Find a guard">
              <SelectItem value={ALL}>All guards</SelectItem>
              {guards.map((g) => (
                <SelectItem key={g.id} value={g.id} description={g.hint}>
                  {g.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {sites.length > 1 ? (
            <SiteFilter sites={sites} value={initial.site ?? ALL_SITES} onChange={(v) => setFilter("site", v === ALL_SITES ? "" : v)} />
          ) : (
            <span className="flex h-9 items-center justify-center rounded-full bg-muted/40 px-3 text-xs font-medium text-muted-foreground tabular-nums">
              {shifts.length} shift{shifts.length === 1 ? "" : "s"}
            </span>
          )}
          <label className="col-span-2 flex h-9 items-center gap-2 rounded-full bg-muted/70 px-3 ring-1 ring-border/60 focus-within:ring-2 focus-within:ring-ring/50">
            <Search className="size-4 text-muted-foreground" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${shifts.length} shifts by guard or site`} className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
          </label>
          <div className="col-span-2 flex flex-wrap gap-1.5">
            <RoleChip active={roleFilter === "all"} onClick={() => setRoleFilter("all")} label="All" count={shifts.length} />
            {ROLE_FILTERS.map((f) => (
              <RoleChip key={f.role} active={roleFilter === f.role} onClick={() => setRoleFilter(f.role)} label={f.label} count={roleCounts[f.role] ?? 0} />
            ))}
          </div>
        </div>
        <ul className="min-h-0 flex-1 divide-y divide-app-line-soft overflow-y-auto">
          {listed.length === 0 && (
            <li className="p-6 text-center text-sm text-muted-foreground">
              No shifts {periodPhrase(period.period, period.at, period.today)}. Routes appear here once a guard checks in from the app.
            </li>
          )}
          {listed.map((s) => (
            <li key={s.attendanceId}>
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  // The open shift clicked again: back to every route.
                  setSelected(selected === s.attendanceId ? null : s.attendanceId);
                  // The list sits under the map on narrow screens: bring the map back into view.
                  if (window.matchMedia("(max-width: 1279px)").matches) window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className={cn("flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/60", selected === s.attendanceId && "bg-sky-50 ring-1 ring-sky-500/30 ring-inset dark:bg-sky-500/10")}
              >
                {/* The ring is the route's colour on the map. */}
                <span
                  className="relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-full text-xs font-semibold text-white ring-2 ring-offset-1 ring-offset-card"
                  style={{ background: hueOf(s.attendanceId), ["--tw-ring-color" as string]: hueOf(s.attendanceId) }}
                  aria-hidden
                >
                  {initials(s.guardName)}
                  <DpImg id={s.guardId} />
                </span>
                <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{s.guardName}</span>
                  {!s.checkOutAt ? (
                    <SignalChip state={guardState(position(s), false, now)} />
                  ) : (
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{duration(s.workedMinutes ?? 0)}</span>
                  )}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {s.siteName} · {new Date(s.checkInAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" })},{" "}
                  {istClock(new Date(s.checkInAt).getTime())}
                  {s.checkOutAt ? ` - ${istClock(new Date(s.checkOutAt).getTime())}` : ""}
                </span>
                {s.deviceFlag && (
                  <span className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-amber-700">
                    <TriangleAlert className="size-3 shrink-0" /> {s.deviceFlag === "shared_device" ? "Another guard's phone" : "Unapproved phone"}
                  </span>
                )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      {/* Map and playback */}
      <div className="order-1 flex min-h-0 flex-col gap-3 xl:order-2">
        <div className="relative h-[55vh] min-h-[380px] xl:h-auto xl:flex-1">
          {shift ? (
            <TrailMap points={points} stats={stats} site={shift.site} head={head} clock={clockRef} playing={playing} pan={pan} who={who} className="h-full" search />
          ) : overview.length > 0 ? (
            <RoutesOverview shifts={overview} onPick={setSelected} className="h-full" />
          ) : (
            <div className="grid h-full place-items-center rounded-xl border border-app-line-soft bg-muted text-sm text-muted-foreground">No shifts {periodPhrase(period.period, period.at, period.today)}.</div>
          )}
          {shift && (
            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setSelected(null);
              }}
              className="absolute bottom-6 left-3 inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1.5 text-xs font-semibold shadow-md ring-1 ring-border hover:bg-muted"
            >
              <MapIcon className="size-3.5" /> All routes
            </button>
          )}
          {loading && <div className="absolute top-3 left-3 rounded-full bg-card px-3 py-1.5 text-xs font-medium shadow">Loading the route…</div>}
          {shift && !loading && points.length <= 1 && (
            <div className="absolute inset-x-3 top-28 flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 shadow ring-1 ring-amber-200 md:top-16 md:right-16">
              <MapPinOff className="mt-0.5 size-4 shrink-0" />
              <p>Only the check-in point was recorded. Either the shift has just started or the phone was not sending its location (background location off, or the app closed in Expo Go).</p>
            </div>
          )}
        </div>
        {points.length > 1 && (
          <div className="flex items-center gap-3 rounded-2xl border border-app-line bg-card px-3 py-2.5">
            <button
              type="button"
              onClick={() => {
                if (head >= points.length - 1) setHead(0);
                setPlaying((p) => !p);
              }}
              className="press grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"
              aria-label={playing ? "Pause" : "Play the route"}
            >
              {playing ? <Pause className="size-4" /> : <Play className="size-4 translate-x-px" />}
            </button>
            <div className="min-w-0 flex-1">
              <input
                type="range"
                min={0}
                max={points.length - 1}
                value={head}
                onChange={(e) => {
                  setPlaying(false);
                  setHead(Number(e.target.value));
                }}
                className="w-full"
                aria-label="Position in the route"
              />
              <div className="mt-1 flex justify-between text-xs tabular-nums text-muted-foreground">
                <span>{istClock(points[0]!.at)}</span>
                <span className="font-semibold text-foreground">
                  {at ? istClockSeconds(at.at) : ""}
                  {at?.inside === false ? " · outside" : ""}
                  {at?.battery != null ? ` · ${at.battery}%` : ""}
                </span>
                <span>{istClock(points.at(-1)!.at)}</span>
              </div>
            </div>
            <div className="flex shrink-0 rounded-full bg-muted/70 p-0.5 ring-1 ring-border/60">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSpeed(s)}
                  aria-pressed={speed === s}
                  className={cn("rounded-full px-2.5 py-1 text-xs font-semibold", speed === s ? "bg-background shadow-sm ring-1 ring-border" : "text-muted-foreground")}
                >
                  {s}×
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <PersonPreviewDialog personId={profileId} onClose={() => setProfileId(null)} />

      {/* Summary and timeline: only once a shift is picked. */}
      {shift && (
      <aside className="order-2 flex max-h-[65vh] min-h-0 flex-col overflow-hidden rounded-2xl border border-app-line bg-card xl:order-3 xl:h-[calc(100dvh-190px)] xl:max-h-none">
        {shift ? (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="p-4 pb-3">
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => setProfileId(shift.guardId)}
                    aria-label={`${shift.guardName}: full profile`}
                    className="press relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-full text-base font-semibold text-white"
                    style={{ background: hueOf(shift.attendanceId) }}
                  >
                    {initials(shift.guardName)}
                    <DpImg id={shift.guardId} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <button type="button" onClick={() => setProfileId(shift.guardId)} className="block max-w-full truncate text-left font-semibold hover:underline">
                      {shift.guardName}
                    </button>
                    <p className="truncate text-xs text-muted-foreground">
                      <span className="font-mono">{shift.guardCode}</span> · {shift.siteName}
                    </p>
                    {!shift.checkOutAt && (
                      <span className="mt-1 flex flex-wrap gap-1.5">
                        <span className="rounded-full bg-emerald-600/12 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">On duty</span>
                        <SignalChip state={guardState(position(shift), false, now)} />
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setSelected(null);
                    }}
                    aria-label="Back to every route"
                    className="grid size-7 shrink-0 place-items-center rounded-full hover:bg-muted"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              </div>
              <div className="border-t border-app-line-soft">
                <DutyLine duty={shift.duty} now={now} past={!!shift.checkOutAt} />
              </div>
              <div className="border-t border-app-line-soft px-4 py-3">
                <RouteStats
                  onDutyMin={((shift.checkOutAt ? new Date(shift.checkOutAt).getTime() : points.at(-1)?.at ?? new Date(shift.checkInAt).getTime()) - new Date(shift.checkInAt).getTime()) / 60_000}
                  stats={stats}
                  points={points}
                />
              </div>
              <p className="flex items-center gap-2 border-t border-app-line-soft px-4 py-2.5 text-xs text-muted-foreground">
                <Smartphone className="size-3.5 shrink-0" />
                <span className="truncate">
                  {shift.device ? `${shift.device.label}${shift.device.appVersion ? ` · ${appLabel(shift.device.appVersion)}` : ""}` : "Phone not registered"}
                </span>
              </p>
              <div className="space-y-2 border-t border-app-line-soft px-4 py-3">
                {!shift.checkOutAt && <WakeButton guardId={shift.guardId} name={shift.guardName} />}
                <div className="flex gap-2">
                  {shift.phone && (
                    <a href={`tel:${shift.phone}`} className="press inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-primary px-3 text-sm font-medium text-primary-foreground">
                      <Phone className="size-4" /> Call
                    </a>
                  )}
                  {!shift.checkOutAt && (
                    <Link href="/console/live" onClick={() => focusLiveGuard(shift.guardId)} className="press inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-medium ring-1 ring-border hover:bg-muted">
                      <Radar className="size-4" /> Live map
                    </Link>
                  )}
                </div>
              </div>
              <div className="border-t border-app-line-soft p-2">
                <p className="px-2 pt-1 pb-1 text-xs font-semibold">Timeline</p>
                <RouteTimeline
                  events={events}
                  onPick={(e, i) => {
                    setPlaying(false);
                    setHead(e.index);
                    if (e.lat != null && e.lng != null) setPan({ lat: e.lat, lng: e.lng, key: `${e.at}-${i}` });
                  }}
                />
              </div>
            </div>
          </>
        ) : (
          <div className="space-y-3 p-4 text-sm">
            <p className="font-semibold">
              {shifts.length} shift{shifts.length === 1 ? "" : "s"}
              {` ${periodPhrase(period.period, period.at, period.today)}`}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-emerald-500/10 p-3">
                <p className="text-xs text-muted-foreground">On duty</p>
                <p className="text-lg font-semibold tabular-nums">{shifts.filter((s) => !s.checkOutAt).length}</p>
              </div>
              <div className="rounded-xl bg-muted p-3">
                <p className="text-xs text-muted-foreground">Sites</p>
                <p className="text-lg font-semibold tabular-nums">{new Set(shifts.map((s) => s.siteId)).size}</p>
              </div>
            </div>
            <p className="text-muted-foreground">
              Every route is on the map in its own colour, matching the dot beside each name in the list. Pick a path, a guard or a row to see that
              shift&apos;s route, timeline and playback.
            </p>
            {shifts.length > overview.length && <p className="text-xs text-muted-foreground">The map shows the first {overview.length}; narrow by site or guard to see the rest.</p>}
          </div>
        )}
      </aside>
      )}
    </div>
  );
}

/** An open shift's phone right now, in Live tracking's words and colours. */
function SignalChip({ state }: { state: GuardState }) {
  return <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", STATE_CHIP[state])}>{STATE_LABEL[state]}</span>;
}
