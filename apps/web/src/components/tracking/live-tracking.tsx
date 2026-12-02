"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Battery,
  BatteryCharging,
  BatteryLow,
  BatteryWarning,
  CircleCheck,
  CircleHelp,
  CircleMinus,
  CircleX,
  Crosshair,
  History,
  Expand,
  Maximize,
  Minimize,
  LocateOff,
  Phone,
  Route,
  Search,
  ShieldCheck,
  Smartphone,
  UserRoundX,
  UsersRound,
  X,
} from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { EVENTS, LIVE_MAP_CHANNEL, type LivePosition, type PositionBatch } from "@nbss/shared/realtime";

import { PersonPreviewDialog } from "@/components/console/person-preview";
import { DpImg, useDpLookup } from "@/components/dp";
import { takeLiveFocus } from "@/components/tracking/live-handoff";
import { LiveMap, type LiveMarker, type LiveSite } from "@/components/tracking/live-map";
import { ALL_SITES, DutyLine, RouteStats, RouteTimeline, SiteFilter, WakeButton, routeEvents, useShiftSos, type Duty, type RouteEvent } from "@/components/tracking/route-panel";
import { initials } from "@/lib/ui/initials";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { toast } from "sonner";

import { reviewFlaggedPunch, setDeviceStatus } from "@/app/console/devices/actions";
import {
  STATE_CHIP,
  STATE_COLOR,
  STATE_LABEL,
  ago,
  appLabel,
  guardState,
  heardAt,
  istClock,
  km,
  toPoints,
  trailStats,
  type GuardState,
  type TrailPoint,
  type TrailStats,
  type TrailTuple,
} from "@/lib/tracking";
import { cn, matchesSearch } from "@/lib/utils";

export type DutyGuard = {
  attendanceId: string;
  guardId: string;
  name: string;
  code: string;
  phone: string | null;
  /** The signed-in role and trade, for the role filter: field officer, supervisor, guard, housekeeper. */
  role: string | null;
  trade: string | null;
  /** Null for a field officer, who checks in from anywhere. */
  siteId: string | null;
  siteName: string;
  checkInAt: string;
  /**
   * When the guard is meant to be on duty: the rostered shift this punch answered
   * (timestamps), else the site's daily window ("HH:MM:SS", IST), else null.
   */
  duty: Duty;
  status: string;
  deviceFlag: string | null;
  /** When the watchdog last told the guard (and, after 20 min, the supervisors) the phone went silent. */
  silentAlertedAt: string | null;
  device: {
    /** guard_devices.id, for approving it from the card. */
    id: string;
    label: string;
    platform: string | null;
    appVersion: string | null;
    permission: string | null;
    gps: boolean | null;
    batteryOptimized: boolean | null;
    /** The three below arrive from app builds after 0060; null from older ones. */
    notifications: boolean | null;
    precise: boolean | null;
    autostart: string | null;
    /** The camera, for the live profile photo (0086): granted, denied, blocked or unavailable. */
    camera: string | null;
    /** When a supervisor saw Autostart on, on the phone itself. */
    /** When the phone last reported its permissions (or was last seen, before 0060). */
    checkedAt: string | null;
    approved: boolean;
  } | null;
};

export type NotArrived = { shiftId: string; guardId: string; name: string; code: string; phone: string | null; siteId: string; siteName: string; startsAt: string };

type RoleKey = "field_officer" | "supervisor" | "guard_reliever" | "guard" | "housekeeping";

/** Which role a person is filtered under. */
function roleKey(role: string | null, trade: string | null): RoleKey {
  if (role === "field_officer") return "field_officer";
  if (role === "supervisor") return "supervisor";
  if (role === "guard_reliever") return "guard_reliever";
  if (trade === "housekeeping") return "housekeeping";
  return "guard";
}

/** The role picker's order: by rank, most senior first. */
const ROLE_FILTERS: { role: RoleKey; label: string }[] = [
  { role: "field_officer", label: "Field Officer" },
  { role: "supervisor", label: "Supervisor" },
  { role: "guard_reliever", label: "Guard Reliever" },
  { role: "guard", label: "Guard" },
  { role: "housekeeping", label: "Housekeeper" },
];
const ALL_ROLES = "all";

const STATE_FILTERS: { key: "all" | GuardState; label: string }[] = [
  { key: "all", label: "All" },
  { key: "inside", label: "Inside" },
  { key: "outside", label: "Outside" },
  { key: "offline", label: "No signal" },
  { key: "sos", label: "SOS" },
];

/** One filter pill: a label and its count, highlighted when it is the active filter. */
function Chip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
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

const NO_TRAIL: TrailPoint[] = [];

/** Seconds between re-reads while the live channel cannot connect. */
const FALLBACK_S = 15;

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/**
 * Live Tracking: every guard on duty, where they are now, and the path they
 * have walked since checking in.
 *
 * Positions arrive as one batch every fifteen seconds on the private `live-map`
 * channel (0005/0022 → broadcast_positions). The page also re-reads the table
 * every minute, so a dropped socket costs a minute of staleness, never a frozen
 * map that looks live.
 *
 * `channels`: `live-map` for the office; a supervisor, who may not open it (0077),
 * listens on each of their own sites' channels instead, which carry the same batch
 * cut down to that site.
 */
export function LiveTracking({
  guards,
  initialPositions,
  sites,
  sosGuards,
  notArrived,
  channels = [LIVE_MAP_CHANNEL],
}: {
  guards: DutyGuard[];
  initialPositions: LivePosition[];
  sites: LiveSite[];
  sosGuards: string[];
  notArrived: NotArrived[];
  channels?: string[];
}) {
  const router = useRouter();
  // Profile photos for the pins (the rows draw theirs with <DpImg>).
  const dpOf = useDpLookup();
  const now = useNow(10_000);
  // What realtime has told us since the page was drawn. Merged over the server's
  // positions below, the newer of the two winning, so a refresh never moves a dot back.
  const [heard, setHeard] = useState<Record<string, LivePosition>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lng: number; key: string; offset?: { x: number; y: number } } | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [role, setRole] = useState<string>(ALL_ROLES);
  // One site, or every site (the default).
  const [site, setSite] = useState<string>(ALL_SITES);
  const atSite = (siteId: string) => site === ALL_SITES || siteId === site;
  const [query, setQuery] = useState("");
  const [loadedTrail, setLoadedTrail] = useState<{ id: string; points: TrailPoint[] } | null>(null);
  const [live, setLive] = useState(false);
  // The guard's full profile, from their name or photo on the card.
  const [profileId, setProfileId] = useState<string | null>(null);
  const openProfile = (id: string) => {
    // The dialog draws outside the map, so full screen would hide it.
    if (document.fullscreenElement) void document.exitFullscreen();
    setProfileId(id);
  };

  const positions = useMemo(() => {
    const next: Record<string, LivePosition> = Object.fromEntries(initialPositions.map((p) => [p.guard_id, p]));
    for (const p of Object.values(heard)) {
      const known = next[p.guard_id];
      if (!known || (heardAt(p) ?? 0) >= (heardAt(known) ?? 0)) next[p.guard_id] = { ...known, ...p };
    }
    return next;
  }, [initialPositions, heard]);

  const onDuty = useMemo(() => new Set(guards.map((g) => g.guardId)), [guards]);
  // Read by the channel below through a ref: as a dependency, every refresh of the guard
  // list tore the channel down and opened it again, and the map sat on "Connecting…".
  const onDutyRef = useRef(onDuty);
  useEffect(() => {
    onDutyRef.current = onDuty;
  }, [onDuty]);

  // A string, so a parent passing a fresh array each render does not reopen the channels.
  const channelKey = channels.join(",");

  // The batch, and a slow re-read behind it.
  useEffect(() => {
    const supabase = supabaseBrowser();
    let cancelled = false;
    const merge = (list: LivePosition[]) =>
      setHeard((cur) => {
        const next = { ...cur };
        for (const p of list) next[p.guard_id] = { ...next[p.guard_id], ...p };
        return next;
      });

    const topics = channelKey.split(",").filter(Boolean);
    const joined = new Set<string>();
    const subs = topics.map((topic) =>
      supabase
        .channel(topic, { config: { private: true } })
        .on("broadcast", { event: EVENTS.positions }, ({ payload }) => {
          const batch = payload as PositionBatch;
          merge(batch.positions ?? []);
          // Somebody checked in since the page was drawn.
          if ((batch.positions ?? []).some((p) => !onDutyRef.current.has(p.guard_id))) router.refresh();
        }),
    );

    void supabase.auth.getSession().then(async ({ data }) => {
      if (cancelled) return;
      if (data.session?.access_token) await supabase.realtime.setAuth(data.session.access_token);
      // Live once subscribed; back to Connecting only if the socket really drops
      // (supabase-js rejoins by itself and reports SUBSCRIBED again).
      subs.forEach((channel, i) =>
        channel.subscribe((status) => {
          if (status === "SUBSCRIBED") joined.add(topics[i]!);
          else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") joined.delete(topics[i]!);
          subscribed = joined.size > 0;
          setLive(subscribed);
        }),
      );
    });

    // The re-read behind the channel: every minute while it is live, and every few
    // seconds while it cannot connect, so the map keeps moving either way.
    let subscribed = false;
    let lastRead = Date.now();
    const reread = setInterval(async () => {
      if (Date.now() - lastRead < (subscribed ? 60_000 : FALLBACK_S * 1000) - 500) return;
      lastRead = Date.now();
      const { data } = await supabase.from("guard_positions").select("*");
      if (data) merge(data as unknown as LivePosition[]);
    }, FALLBACK_S * 1000);

    return () => {
      cancelled = true;
      clearInterval(reread);
      for (const channel of subs) void supabase.removeChannel(channel);
    };
  }, [router, channelKey]);

  const rows = useMemo(
    () =>
      guards.filter((g) => site === ALL_SITES || g.siteId === site).map((g) => {
        const p = positions[g.guardId] ?? null;
        const state = guardState(p, sosGuards.includes(g.guardId), now);
        return { g, p, state };
      }),
    [guards, positions, sosGuards, now, site],
  );

  // Role counts are of the whole site; the state chips count within the chosen role,
  // so "Supervisor" then "No signal" reads as supervisors without signal.
  const roleCounts = useMemo(() => {
    const c: Record<string, number> = { [ALL_ROLES]: rows.length };
    for (const r of rows) {
      const k = roleKey(r.g.role, r.g.trade);
      c[k] = (c[k] ?? 0) + 1;
    }
    return c;
  }, [rows]);

  const ofRole = useMemo(() => (role === ALL_ROLES ? rows : rows.filter((r) => roleKey(r.g.role, r.g.trade) === role)), [rows, role]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: ofRole.length };
    for (const r of ofRole) {
      const k = r.state === "stale" || r.state === "waiting" ? "offline" : r.state;
      c[k] = (c[k] ?? 0) + 1;
    }
    return c;
  }, [ofRole]);

  const shown = ofRole
    .filter((r) => filter === "all" || r.state === filter || (filter === "offline" && (r.state === "stale" || r.state === "waiting")))
    .filter((r) => {
      return matchesSearch(query, r);
    })
    .sort((a, b) => order(a.state) - order(b.state) || a.g.name.localeCompare(b.g.name));

  const baseMarkers: LiveMarker[] = rows
    .filter((r) => r.p)
    .map(({ g, p, state }) => ({
      id: g.guardId,
      lat: p!.lat,
      lng: p!.lng,
      accuracy: p!.accuracy_m,
      initials: initials(g.name),
      photo: dpOf(g.guardId),
      label: g.name.split(" ")[0] ?? g.name,
      sub: p!.battery != null ? `${p!.battery}%` : undefined,
      color: STATE_COLOR[state],
      live: state === "inside" || state === "outside" || state === "sos",
      // Only while the phone is reporting: an old direction is worse than none.
      heading: (state === "inside" || state === "outside" || state === "sos") && p!.heading != null ? p!.heading : null,
    }));

  const sel = rows.find((r) => r.g.guardId === selected) ?? null;

  // The selected guard's path, re-read each time their position moves.
  const selAttendance = sel?.g.attendanceId ?? null;
  const selHeard = heardAt(sel?.p ?? null);
  useEffect(() => {
    if (!selAttendance) return;
    let cancelled = false;
    void supabaseBrowser()
      .rpc("guard_trail", { p_attendance_id: selAttendance })
      .then(({ data }) => {
        if (cancelled) return;
        const t = data as { points?: TrailTuple[] } | null;
        setLoadedTrail({ id: selAttendance, points: toPoints(t?.points) });
      });
    return () => {
      cancelled = true;
    };
  }, [selAttendance, selHeard]);
  const trail = loadedTrail && loadedTrail.id === selAttendance ? loadedTrail.points : NO_TRAIL;

  const stats = useMemo(() => (trail.length > 1 ? trailStats(trail) : null), [trail]);
  // The same timeline as Route history: check-in, stops, out of and back into the fence, SOS, now.
  const selSos = useShiftSos(sel ? { attendanceId: sel.g.attendanceId, guardId: sel.g.guardId, from: sel.g.checkInAt, to: null } : null);
  const events = useMemo(() => routeEvents(trail, stats, selSos), [trail, stats, selSos]);
  // A moment from the timeline being looked at: the guard's own marker is moved there,
  // the path after it turns to a ghost, and a faint marker holds their real position.
  // Only for the guard it was picked on; picking someone else drops it.
  const [moment, setMoment] = useState<{ guard: string; event: RouteEvent; i: number } | null>(null);
  const atMoment = moment && sel && moment.guard === sel.g.guardId && moment.event.index < trail.length ? moment : null;
  const goTo = (e: RouteEvent, i: number) => {
    if (e.lat == null || e.lng == null || !sel) return;
    setMoment(e.kind === "now" ? null : { guard: sel.g.guardId, event: e, i });
    setFocus({ lat: e.lat, lng: e.lng, key: `${e.at}-${i}-${Date.now()}`, offset: document.fullscreenElement ? clearOfCard() : undefined });
  };
  /** Back from an earlier moment to where the guard is now. */
  const backToNow = () => {
    setMoment(null);
    if (sel?.p) setFocus({ lat: sel.p.lat, lng: sel.p.lng, key: `${sel.g.guardId}:now:${Date.now()}`, offset: document.fullscreenElement ? clearOfCard() : undefined });
  };

  const markers: LiveMarker[] = baseMarkers.flatMap((m) => {
    if (!atMoment || m.id !== atMoment.guard) return [m];
    const then = trail[atMoment.event.index]!;
    return [
      { ...m, lat: then.lat, lng: then.lng, accuracy: null, sub: istClock(atMoment.event.at), live: false, heading: null },
      { ...m, id: `${m.id}:now`, label: "Now", sub: undefined, live: false, heading: null, accuracy: null, ghost: true },
    ];
  });

  // A guard picked: the camera goes to them, or to their site while no fix has come in yet.
  function pick(id: string | null) {
    // The faint "now" marker, or the shown guard clicked again: back to the present.
    if (id && (id.endsWith(":now") || (atMoment && id === atMoment.guard))) return backToNow();
    setSelected(id);
    if (!id) return;
    const p = positions[id];
    const site = sites.find((s) => s.id === guards.find((g) => g.guardId === id)?.siteId);
    const at = p ? { lat: p.lat, lng: p.lng } : site ? { lat: site.lat, lng: site.lng } : null;
    // Only full screen draws the panel over the map; otherwise it has its own column.
    if (at) setFocus({ ...at, key: `${id}:${Date.now()}`, offset: document.fullscreenElement ? clearOfCard() : undefined });
  }

  // Sent here from another screen (the dashboard's punch, say) to look at one guard:
  // picked once on arrival. The id is handed over in session storage, not the address.
  const handoff = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    // Held in a ref: the id is gone from storage once read, and Strict Mode runs this twice.
    if (handoff.current === undefined) handoff.current = takeLiveFocus();
    const id = handoff.current;
    if (!id || !guards.some((g) => g.guardId === id)) return;
    const t = setTimeout(() => pick(id), 0);
    return () => clearTimeout(t);
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Where the open card is not: the camera is moved half the card's size away from it,
  // so the guard lands in the middle of the map that can still be seen. The card sits on
  // the left on a desk (380 px, 12 px in) and along the bottom on a phone.
  function clearOfCard(): { x: number; y: number } {
    const wide = typeof window !== "undefined" && window.matchMedia("(min-width: 640px)").matches;
    if (wide) return { x: -Math.round((380 + 12) / 2), y: 0 };
    const h = stage.current?.clientHeight ?? 500;
    return { x: 0, y: Math.round(Math.min(h * 0.6, h - 120) / 2) };
  }

  // Full screen is the map and the guard's card together. The map's own button made only
  // the map full screen, and the card (drawn over it, outside it) vanished.
  const stage = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  // Each press of "Overall view" frames everyone again.
  const [overview, setOverview] = useState(0);
  const showEveryone = () => {
    pick(null);
    setOverview((n) => n + 1);
  };
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.current?.requestFullscreen?.();
  };

  return (
    // Route history's shape: everyone on the left, the map in the middle, the picked
    // guard on the right. On a phone the map comes first, then the guard, then the list.
    // With nobody picked, the map takes the right column too.
    <div className={cn("grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]", sel && "xl:grid-cols-[340px_minmax(0,1fr)_340px]")}>
      {sel && (
        <aside className="order-2 min-h-0 overflow-hidden rounded-2xl border border-app-line bg-card lg:order-3 lg:col-span-2 xl:col-span-1 xl:h-[calc(100dvh-190px)]">
          <GuardCard
            docked
            row={sel}
            now={now}
            trail={trail}
            stats={stats}
            events={events}
            onEvent={goTo}
            moment={atMoment ? { i: atMoment.i, at: atMoment.event.at, text: atMoment.event.text } : null}
            onNow={backToNow}
            onClose={() => setSelected(null)}
            onProfile={() => openProfile(sel.g.guardId)}
            onCenter={() => sel.p && setFocus({ lat: sel.p.lat, lng: sel.p.lng, key: `${sel.g.guardId}:${Date.now()}` })}
          />
        </aside>
      )}

      <div ref={stage} className={cn("relative order-1 h-[62vh] min-h-[420px] bg-card lg:order-2 lg:h-[calc(100dvh-190px)]", full && "h-screen lg:h-screen")}>
        <LiveMap
          sites={site === ALL_SITES ? sites : sites.filter((x) => x.id === site)}
          frameKey={`${site}|${overview}`}
          guards={markers}
          selected={selected}
          onSelect={pick}
          trail={selected ? trail : undefined}
          upTo={atMoment?.event.index ?? null}
          focus={focus}
          className="h-full"
          search
          people={rows.flatMap((r) =>
            r.p ? [{ id: r.g.guardId, name: r.g.name, sub: [r.g.code, r.g.siteName].filter(Boolean).join(" · "), lat: r.p.lat, lng: r.p.lng }] : [],
          )}
        />
        {/* Stacked down the left, clear of Map / Satellite and the full-screen button on the right. */}
        <div className="pointer-events-none absolute top-3 left-3 flex max-w-[calc(100%-4.5rem)] flex-col items-start gap-2 sm:max-w-[calc(100%-15rem)]">
          <span className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-card/95 px-3 py-1.5 text-xs font-semibold shadow-sm ring-1 ring-border">
            <span className={cn("size-2 rounded-full", live ? "animate-pulse bg-emerald-500" : "bg-amber-500")} />
            {live ? `Live · ${rows.length} on duty` : `Every ${FALLBACK_S} s · ${rows.length} on duty`}
          </span>
        </div>
        {/* The "viewing an earlier moment" banner sits at the foot of the map, clear of the
            top-centre place search it used to overlap. */}
        {atMoment && sel && (
          <span className="pointer-events-auto absolute bottom-3 left-1/2 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-2xl bg-slate-900/95 py-1 pr-1 pl-3 text-xs text-white shadow-md">
            <History className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">
              <span className="font-semibold">{sel.g.name.split(" ")[0]}</span> at {istClock(atMoment.event.at)} · {atMoment.event.text}
            </span>
            <button type="button" onClick={backToNow} className="shrink-0 rounded-full bg-white px-2.5 py-1 font-semibold text-slate-900 hover:bg-slate-100">
              Back to now
            </button>
          </span>
        )}
        <button
          type="button"
          onClick={toggleFull}
          aria-label={full ? "Leave full screen" : "Full screen"}
          className="absolute top-[60px] right-3 z-10 grid size-10 place-items-center rounded-md bg-card text-foreground shadow-md ring-1 ring-border hover:bg-muted"
        >
          {full ? <Minimize className="size-5" /> : <Maximize className="size-5" />}
        </button>
        {/* One press back to the whole picture: no guard picked, everyone on duty framed. */}
        <button
          type="button"
          onClick={showEveryone}
          aria-label="Overall view: show everyone"
          title="Overall view"
          className="absolute top-[110px] right-3 z-10 grid size-10 place-items-center rounded-md bg-card text-foreground shadow-md ring-1 ring-border hover:bg-muted"
        >
          <Expand className="size-5" />
        </button>

        {/* Full screen shows only the map, so there the guard's panel floats over it. */}
        {full && sel && (
          <GuardCard
            row={sel}
            now={now}
            trail={trail}
            stats={stats}
            events={events}
            onEvent={goTo}
            moment={atMoment ? { i: atMoment.i, at: atMoment.event.at, text: atMoment.event.text } : null}
            onNow={backToNow}
            onClose={() => setSelected(null)}
            onProfile={() => openProfile(sel.g.guardId)}
            onCenter={() => sel.p && setFocus({ lat: sel.p.lat, lng: sel.p.lng, key: `${sel.g.guardId}:${Date.now()}`, offset: clearOfCard() })}
          />
        )}
      </div>

      <PersonPreviewDialog personId={profileId} onClose={() => setProfileId(null)} />

      {/* Below the map on a phone, beside it on a desk: always its own scroll, so a
          list of two hundred guards never pushes the map off the screen. */}
      <aside className="order-3 flex max-h-[75vh] min-h-0 flex-col overflow-hidden rounded-2xl border border-app-line bg-card lg:order-1 lg:h-[calc(100dvh-190px)] lg:max-h-none">
        <div className="space-y-3 border-b border-app-line-soft p-3">
          <div className={cn("grid gap-2", sites.length > 1 && "grid-cols-2")}>
            {sites.length > 1 && <SiteFilter sites={sites} value={site} onChange={setSite} className="h-10" />}
            {/* Every role is listed, 0 or not, so the office always sees a field officer or supervisor could be picked. */}
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger aria-label="Role" className="h-10 w-full rounded-full border-0 bg-muted/70 px-3 ring-1 ring-border/60">
                <UsersRound className="size-4 shrink-0 text-muted-foreground" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="start" searchable={false}>
                <SelectItem value={ALL_ROLES}>
                  All roles <span className="text-muted-foreground tabular-nums">{roleCounts[ALL_ROLES] ?? 0}</span>
                </SelectItem>
                {ROLE_FILTERS.map((f) => (
                  <SelectItem key={f.role} value={f.role}>
                    {f.label} <span className="text-muted-foreground tabular-nums">{roleCounts[f.role] ?? 0}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label className="flex h-10 items-center gap-2 rounded-full bg-muted/70 px-3.5 ring-1 ring-border/60 focus-within:ring-2 focus-within:ring-ring/50">
            <Search className="size-4 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search guard, code or site"
              className="min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <div className="flex flex-wrap gap-1.5">
            {STATE_FILTERS.map((f) => (
              <Chip key={f.key} active={filter === f.key} onClick={() => setFilter(f.key)} label={f.label} count={counts[f.key] ?? 0} />
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {guards.length === 0 && (
            <p className="p-6 text-center text-sm text-muted-foreground">
              Nobody is checked in. Guards appear here the moment they check in from the app, and are followed until they check out.
            </p>
          )}
          {guards.length > 0 && shown.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No guard matches.</p>}
          <ul className="divide-y divide-app-line-soft">
            {shown.map(({ g, p, state }) => {
              const open = selected === g.guardId;
              return (
                <li key={g.guardId} className={cn(open && "bg-sky-50 dark:bg-sky-500/10")}>
                  <button type="button" onClick={() => (open && atMoment ? backToNow() : pick(open ? null : g.guardId))} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/50">
                    <span className="relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-full text-xs font-semibold text-white" style={{ background: STATE_COLOR[state] }}>
                      {initials(g.name)}
                      <DpImg id={g.guardId} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold">{g.name}</span>
                        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold", STATE_CHIP[state])}>{STATE_LABEL[state]}</span>
                      </span>
                      {g.code && <span className="block font-mono text-xs font-medium text-muted-foreground">{g.code}</span>}
                      <span className="flex items-center gap-x-2.5 truncate text-xs text-muted-foreground">
                        <span className="truncate">{g.siteName}</span>
                        <BatteryChip level={p?.battery ?? null} charging={p?.charging ?? null} />
                        <span className="shrink-0">{ago(heardAt(p), now)}</span>
                        {g.deviceFlag && <AlertTriangle className="size-3.5 shrink-0 text-amber-600" aria-label="Phone flagged" />}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {notArrived.some((n) => atSite(n.siteId)) && (
            <div className="border-t border-app-line p-3">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-rose-700">
                <UserRoundX className="size-4" /> Not arrived · {notArrived.filter((n) => atSite(n.siteId)).length}
              </p>
              <ul className="space-y-1.5">
                {notArrived.filter((n) => atSite(n.siteId)).map((n) => (
                  <li key={n.shiftId} className="flex items-center gap-2.5 rounded-xl bg-rose-500/5 px-2.5 py-2 text-sm">
                    <button
                      type="button"
                      onClick={() => openProfile(n.guardId)}
                      aria-label={`${n.name}: full profile`}
                      className="press relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-rose-500/15 text-xs font-semibold text-rose-700"
                    >
                      {initials(n.name)}
                      <DpImg id={n.guardId} />
                    </button>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{n.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {n.siteName} · due {new Date(n.startsAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true })}
                      </span>
                    </span>
                    {n.phone && (
                      <a href={`tel:${n.phone}`} aria-label={`Call ${n.name}`} className="grid size-8 place-items-center rounded-full ring-1 ring-border hover:bg-muted">
                        <Phone className="size-3.5" />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

type Row = { g: DutyGuard; p: LivePosition | null; state: GuardState };

/**
 * The detail card for one guard, floating over the map: who, where, how their
 * phone is doing, and what to do about it. Bottom-left on a desk, full width on a
 * phone, so it never hides the dot it describes for long.
 */
function GuardCard({
  row: { g, p, state },
  docked = false,
  now,
  trail,
  stats,
  events,
  onEvent,
  moment,
  onNow,
  onClose,
  onProfile,
  onCenter,
}: {
  row: Row;
  /** In the page's own column rather than floating over the map. */
  docked?: boolean;
  now: number;
  trail: TrailPoint[];
  stats: TrailStats | null;
  events: RouteEvent[];
  onEvent: (e: RouteEvent, i: number) => void;
  /** The timeline moment shown on the map, if one is. */
  moment: { i: number; at: number; text: string } | null;
  /** Back to where the guard is now. */
  onNow: () => void;
  onClose: () => void;
  onProfile: () => void;
  onCenter: () => void;
}) {
  const since = new Date(g.checkInAt).getTime();
  const warn = g.device && (g.device.permission !== "always" || g.device.gps === false || g.device.batteryOptimized === true);
  return (
    <div
      className={
        docked
          ? "h-full overflow-y-auto"
          : "absolute inset-x-3 bottom-3 z-10 max-h-[calc(100%-4.5rem)] overflow-y-auto rounded-2xl bg-card/98 shadow-xl ring-1 ring-border backdrop-blur sm:right-auto sm:w-[380px]"
      }
    >
      <div className="flex items-start gap-3 p-4 pb-3">
        <button type="button" onClick={onProfile} aria-label={`${g.name}: full profile`} className="press relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-full text-base font-semibold text-white" style={{ background: STATE_COLOR[state] }}>
          {initials(g.name)}
          <DpImg id={g.guardId} />
        </button>
        <div className="min-w-0 flex-1">
          {/* While an earlier moment is shown, the name brings the map back to now. */}
          <button type="button" onClick={moment ? onNow : onProfile} className="block max-w-full truncate text-left text-base font-semibold hover:underline">
            {g.name}
          </button>
          <p className="truncate text-xs text-muted-foreground">
            <span className="font-mono">{g.code}</span> · {g.siteName}
          </p>
          <span className={cn("mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold", STATE_CHIP[state])}>{STATE_LABEL[state]}</span>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 shrink-0 place-items-center rounded-full hover:bg-muted">
          <X className="size-4" />
        </button>
      </div>

      {moment && (
        <button
          type="button"
          onClick={onNow}
          className="flex w-full items-center gap-2 border-t border-app-line-soft bg-sky-50 px-4 py-2 text-left text-xs text-sky-900 hover:bg-sky-100 dark:bg-sky-500/10 dark:text-sky-100"
        >
          <History className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            Showing {istClock(moment.at)} · {moment.text}
          </span>
          <span className="shrink-0 font-semibold">Back to now</span>
        </button>
      )}

      <div className="border-t border-app-line-soft">
        <DutyLine duty={g.duty} now={now} />
      </div>

      {/* Right now, from the phone's latest fix. */}
      <dl className="grid grid-cols-3 gap-x-3 gap-y-2.5 border-t border-app-line-soft px-4 py-3 text-xs">
        <Fact label="Checked in" value={istClock(since)} />
        <Fact label="Last heard" value={ago(heardAt(p), now)} />
        <Fact label="Battery" value={p?.battery != null ? `${p.battery}%${p.charging ? " ⚡" : ""}` : "-"} />
        <Fact label="GPS" value={p ? `±${Math.round(p.accuracy_m)} m` : "-"} />
        <Fact label="Speed" value={p?.speed_mps != null ? `${(p.speed_mps * 3.6).toFixed(1)} km/h` : "-"} />
        <Fact label="From centre" value={p?.distance_m != null ? km(p.distance_m) : "-"} />
      </dl>

      {/* The shift so far, as Route history shows it. */}
      <div className="border-y border-app-line-soft px-4 py-3">
        <RouteStats onDutyMin={(now - since) / 60_000} stats={stats} points={trail} />
      </div>

      <div className="space-y-2 px-4 py-3 text-xs">
        <p className="flex items-center gap-2 text-muted-foreground">
          <Smartphone className="size-3.5 shrink-0" />
          <span className="truncate">
            {g.device ? `${g.device.label}${g.device.appVersion ? ` · ${appLabel(g.device.appVersion)}` : ""}` : "Phone not registered"}
          </span>
          {g.device && !g.device.approved && <span className="shrink-0 font-semibold text-amber-700">not approved</span>}
        </p>
        {g.deviceFlag && (
          <p className="flex items-start gap-2 rounded-xl bg-amber-500/10 p-2.5 text-amber-800 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            {g.deviceFlag === "shared_device" ? "Checked in on a phone registered to another guard." : "Checked in on a phone not yet approved for them."} Held for review in Devices.
          </p>
        )}
        {g.device && (!g.device.approved || g.deviceFlag) && <ApproveDevice g={g} />}
        {warn && (
          <p className="flex items-start gap-2 rounded-xl bg-amber-500/10 p-2.5 text-amber-800 dark:text-amber-200">
            <LocateOff className="mt-0.5 size-3.5 shrink-0" />
            {g.device?.gps === false
              ? "GPS was switched off on this phone at its last report."
              : g.device?.permission !== "always"
                ? "Location is not set to “Allow all the time”, so tracking stops when the app is closed."
                : "Battery saver is on for the app, so the phone may stop tracking when the app is closed."}
          </p>
        )}
        {(state === "offline" || state === "stale") && g.silentAlertedAt && (
          <p className="flex items-start gap-2 rounded-xl bg-rose-500/10 p-2.5 text-rose-800 dark:text-rose-200">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            The phone went quiet. NBSS wakes it every few minutes; the last wake-up was at {istClock(new Date(g.silentAlertedAt).getTime())} and asked the guard to open the app.
          </p>
        )}
        {trail.length <= 1 && (
          <p className="text-muted-foreground">No path yet beyond the check-in point.</p>
        )}
      </div>

      {g.device && <Permissions device={g.device} now={now} />}

      <div className="px-4 pb-2">
        <WakeButton guardId={g.guardId} name={g.name} />
      </div>
      <div className="flex gap-2 px-4 pb-4">
        {g.phone && (
          <a href={`tel:${g.phone}`} className="press inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-primary px-3 text-sm font-medium text-primary-foreground">
            <Phone className="size-4" /> Call
          </a>
        )}
        <Link
          href={`/console/routes?attendance=${g.attendanceId}`}
          className="press inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-medium ring-1 ring-border hover:bg-muted"
        >
          <Route className="size-4" /> Full route
        </Link>
        <button type="button" onClick={onCenter} aria-label="Centre on the map" className="press grid size-9 shrink-0 place-items-center rounded-full ring-1 ring-border hover:bg-muted">
          <Crosshair className="size-4" />
        </button>
      </div>

      {events.length > 0 && (
        <div className="border-t border-app-line-soft px-2 py-2">
          <p className="px-2 pt-1 pb-1 text-xs font-semibold">Timeline</p>
          <RouteTimeline events={events} onPick={onEvent} active={moment?.i ?? null} />
        </div>
      )}
    </div>
  );
}

type Verdict = "ok" | "bad" | "ask" | "unknown";

/**
 * What the phone has allowed the app, each a line with a tick or a cross, so a
 * supervisor can see at a glance why a phone stops tracking. Read at the app's
 * last launch or return to the front, not live.
 */
function Permissions({ device: d, now }: { device: NonNullable<DutyGuard["device"]>; now: number }) {
  const android = d.platform !== "ios";
  const older = "update the app to see";
  const rows: { label: string; value: string; verdict: Verdict }[] = [
    {
      label: "Location",
      value: d.permission === "always" ? "Allow all the time" : d.permission === "foreground" ? "Only while using the app" : d.permission === "denied" ? "Not allowed" : "Not reported",
      verdict: d.permission === "always" ? "ok" : d.permission ? "bad" : "unknown",
    },
    {
      label: "Precise location",
      value: d.precise == null ? older : d.precise ? "On" : "Approximate only",
      verdict: d.precise == null ? "unknown" : d.precise ? "ok" : "bad",
    },
    {
      label: "GPS",
      value: d.gps == null ? "Not reported" : d.gps ? "On" : "Switched off",
      verdict: d.gps == null ? "unknown" : d.gps ? "ok" : "bad",
    },
    {
      label: "Notifications",
      value: d.notifications == null ? older : d.notifications ? "Allowed" : "Blocked: wake-ups cannot reach it",
      verdict: d.notifications == null ? "unknown" : d.notifications ? "ok" : "bad",
    },
    {
      label: "Camera",
      value:
        d.camera === "granted"
          ? "Allowed · for the profile photo"
          : d.camera === "denied"
            ? "Not allowed yet"
            : d.camera === "blocked"
              ? "Blocked · the guard allows it in Me → Permissions"
              : d.camera === "unavailable"
                ? "This app version has no camera step"
                : older,
      verdict: d.camera === "granted" ? "ok" : d.camera === "denied" || d.camera === "blocked" ? "ask" : "unknown",
    },
  ];
  if (android) {
    rows.push(
      {
        label: "Battery saver",
        value: d.batteryOptimized == null ? "Not reported" : d.batteryOptimized ? "Restricting the app" : "Unrestricted",
        verdict: d.batteryOptimized == null ? "unknown" : d.batteryOptimized ? "bad" : "ok",
      },
      {
        label: "Autostart",
        // The app reads it (the switch on Xiaomi, Redmi and POCO; whether the app came back by
        // itself after the last restart elsewhere) and reports it with the other permissions.
        value:
          d.autostart === "not_applicable"
            ? "Not needed on this phone"
            : d.autostart === "confirmed"
              ? "On"
              : d.autostart === "needed"
                ? "Not on yet · the guard turns it on in the app, Me → Permissions"
                : older,
        verdict: d.autostart === "not_applicable" || d.autostart === "confirmed" ? "ok" : d.autostart === "needed" ? "ask" : "unknown",
      },
    );
  }
  const bad = rows.filter((r) => r.verdict === "bad").length;
  return (
    <div className="border-t border-app-line-soft px-4 py-3 text-xs">
      <p className="mb-2 flex items-center justify-between gap-2">
        <span className="font-semibold">Phone permissions</span>
        <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", bad ? "bg-rose-500/10 text-rose-700 dark:text-rose-300" : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300")}>
          {bad ? `${bad} to fix` : "All set"}
        </span>
      </p>
      <ul className="space-y-1.5">
        {rows.map((r) => {
          const Icon = r.verdict === "ok" ? CircleCheck : r.verdict === "bad" ? CircleX : r.verdict === "ask" ? CircleHelp : CircleMinus;
          return (
            <li key={r.label} className="flex items-start gap-2">
              <Icon
                className={cn(
                  "mt-px size-3.5 shrink-0",
                  r.verdict === "ok" ? "text-emerald-600" : r.verdict === "bad" ? "text-rose-600" : r.verdict === "ask" ? "text-amber-600" : "text-muted-foreground",
                )}
              />
              <span className="w-28 shrink-0 text-muted-foreground">{r.label}</span>
              <span className={cn("min-w-0 flex-1", r.verdict === "bad" && "font-semibold text-rose-700 dark:text-rose-300", r.verdict === "ask" && "font-medium text-amber-700 dark:text-amber-300", r.verdict === "unknown" && "text-muted-foreground")}>{r.value}</span>
            </li>
          );
        })}
      </ul>
      {d.checkedAt && <p className="mt-2 text-muted-foreground">Reported by the phone {ago(new Date(d.checkedAt).getTime(), now)}.</p>}
    </div>
  );
}

function order(s: GuardState): number {
  return { sos: 0, outside: 1, inside: 2, offline: 3, stale: 4, waiting: 5 }[s];
}

function BatteryChip({ level, charging }: { level: number | null; charging: boolean | null }) {
  if (level == null) return <span>Battery -</span>;
  const Icon = charging ? BatteryCharging : level <= 10 ? BatteryWarning : level <= 25 ? BatteryLow : Battery;
  return (
    <span className={cn("inline-flex items-center gap-1 tabular-nums", level <= 20 && !charging && "font-semibold text-rose-600")}>
      <Icon className="size-3.5" /> {level}%
    </span>
  );
}

function Fact({ label, value, icon: Icon }: { label: string; value: string; icon?: typeof Battery }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex items-center gap-1 truncate font-medium">
        {Icon && <Icon className="size-3.5 shrink-0 text-muted-foreground" />}
        {value}
      </dd>
    </div>
  );
}

/**
 * Approves the guard's phone from the map card, and accepts the check-in it held, so a
 * supervisor who has just seen the guard on the map does not have to go to Devices.
 */
function ApproveDevice({ g }: { g: DutyGuard }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const approve = async () => {
    if (!g.device) return;
    setBusy(true);
    const r = await setDeviceStatus(g.device.id, "approved");
    const held = r.ok && g.deviceFlag ? await reviewFlaggedPunch(g.attendanceId, true) : { ok: true as const };
    setBusy(false);
    if (!r.ok) return void toast.error(r.error);
    if (!held.ok) toast.error("The phone is approved, but the check-in could not be accepted. Accept it in Devices.");
    else toast.success(`${g.device.label} approved for ${g.name}.`);
    router.refresh();
  };
  return (
    <button
      type="button"
      onClick={() => void approve()}
      disabled={busy}
      className="press inline-flex h-9 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
    >
      <ShieldCheck className="size-4" />
      {busy ? "Approving…" : g.deviceFlag ? "Approve phone and check-in" : "Approve phone"}
    </button>
  );
}
