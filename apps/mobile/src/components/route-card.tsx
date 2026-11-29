import { History, LocateFixed, LogIn, LogOut, MapPinOff, Navigation2, ShieldCheck, Siren, Timer, WifiOff } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { istTime } from "@nbss/shared/company";
import { duration, km, routeEvents, toPoints, trailStats, type RouteEvent, type TrailPoint, type TrailTuple } from "@nbss/shared/trail";

import { MAP_COLOR, fenceRing, initialsOf, type MapSite } from "@/components/live-map/shared";
import { MapCanvas } from "@/components/map-canvas";
import { Panel, PanelRow } from "@/components/panel";
import { Text } from "@/components/text";
import { supabase } from "@/lib/supabase";
import { color, radius, space } from "@/theme/tokens";

/** A shift's route: its points (re-read every half minute while it is open), stats and timeline. */
export function useRoute(attendanceId: string | null, open: boolean) {
  const [loaded, setLoaded] = useState<{ id: string; points: TrailPoint[] } | null>(null);

  useEffect(() => {
    if (!attendanceId) return;
    let cancelled = false;
    const read = async () => {
      const { data } = await supabase.rpc("guard_trail", { p_attendance_id: attendanceId });
      if (!cancelled) setLoaded({ id: attendanceId, points: toPoints((data as { points?: TrailTuple[] } | null)?.points) });
    };
    void read();
    const poll = open ? setInterval(() => void read(), 30_000) : null;
    return () => {
      cancelled = true;
      if (poll) clearInterval(poll);
    };
  }, [attendanceId, open]);

  const ready = Boolean(attendanceId) && loaded?.id === attendanceId;
  const points = useMemo(() => (ready ? loaded!.points : []), [ready, loaded]);
  const stats = useMemo(() => (points.length > 1 ? trailStats(points) : null), [points]);
  const events = useMemo(() => routeEvents(points, stats, []), [points, stats]);
  return { ready, points, stats, events };
}
export type RouteData = ReturnType<typeof useRoute>;

/**
 * One shift's route, as the website's Live tracking and Route history show it: the path
 * in the fence's colours, how far and how long outside, the stops and the quiet spells,
 * and the timeline. Tapping a moment moves the guard's dot there and dots the way ahead;
 * Back to now (or the moment again) returns. Re-read every half minute while the shift
 * is open.
 */
export function RouteCard({
  attendanceId,
  open,
  name,
  who,
  site,
  title,
}: {
  attendanceId: string;
  /** Still checked in: the route grows while the screen is open. */
  open: boolean;
  /** First name, for the dot's label. */
  name: string;
  /** Their profile id: their photo in the dot. */
  who?: string;
  site: MapSite | null;
  /** "Today's route", "Route · 27 Oct". */
  title: string;
}) {
  const route = useRoute(attendanceId, open);
  const [moment, setMoment] = useState<number | null>(null);
  const [recenter, setRecenter] = useState(0);
  const picked = moment != null ? route.events[moment] : undefined;
  const at = picked ? route.points[picked.index] : route.points.at(-1);
  const fences = useMemo(() => (site ? [{ id: site.id, name: site.name, ring: fenceRing(site), tone: MAP_COLOR.inside, quiet: true }] : []), [site]);
  const path = useMemo(() => ({ points: route.points, upTo: picked?.index ?? null }), [route.points, picked?.index]);
  const dot = at
    ? [{ id: "guard", who, lat: at.lat, lng: at.lng, tone: at.inside === false ? MAP_COLOR.outside : MAP_COLOR.me, label: name, initials: initialsOf(name), sub: picked ? istTime(new Date(picked.at).toISOString()) : undefined, frame: false }]
    : [];
  return (
    <Panel tone="sky" icon={Navigation2} title={title} subtitle={route.ready ? `${route.points.length} points` : "Loading the route…"} bare>
      <View style={styles.map}>
        <MapCanvas fences={fences} people={dot} path={path} frameKey={`${attendanceId}:${recenter}`} />
        {/* Over the map, a tap to frame the whole route again if it was dragged away. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Recenter the route"
          hitSlop={8}
          onPress={() => setRecenter((n) => n + 1)}
          style={({ pressed }) => [styles.recenter, pressed && styles.recenterPressed]}
        >
          <LocateFixed size={18} color={color.primary} strokeWidth={2.2} />
        </Pressable>
      </View>
      <RouteDetails route={route} moment={moment} onMoment={setMoment} />
    </Panel>
  );
}

/**
 * The route's map and its headline numbers, as one panel: the part worth pinning while
 * the timeline scrolls under it. `moment` (an event index) moves the dot to that point.
 */
export function RouteMapPanel({
  attendanceId,
  route,
  name,
  who,
  site,
  title,
  moment,
  onMoment,
}: {
  attendanceId: string;
  route: RouteData;
  name: string;
  /** Their profile id: their photo in the dot. */
  who?: string;
  site: MapSite | null;
  title: string;
  moment: number | null;
  onMoment: (i: number | null) => void;
}) {
  // Bumped by the recenter button to frame the whole route again after the map was dragged.
  const [recenter, setRecenter] = useState(0);
  const picked = moment != null ? route.events[moment] : undefined;
  const at = picked ? route.points[picked.index] : route.points.at(-1);

  const fences = useMemo(() => (site ? [{ id: site.id, name: site.name, ring: fenceRing(site), tone: MAP_COLOR.inside, quiet: true }] : []), [site]);
  const path = useMemo(() => ({ points: route.points, upTo: picked?.index ?? null }), [route.points, picked?.index]);
  const dot = at
    ? [{ id: "guard", who, lat: at.lat, lng: at.lng, tone: at.inside === false ? MAP_COLOR.outside : MAP_COLOR.me, label: name, initials: initialsOf(name), sub: picked ? istTime(new Date(picked.at).toISOString()) : undefined, frame: false }]
    : [];

  return (
    <Panel tone="sky" icon={Navigation2} title={title} subtitle={route.ready ? `${route.points.length} points` : "Loading the route…"} bare>
      <View style={styles.map}>
        <MapCanvas fences={fences} people={dot} path={path} frameKey={`${attendanceId}:${recenter}`} />
        {/* Over the map, a tap to frame the whole route again if it was dragged away. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Recenter the route"
          hitSlop={8}
          onPress={() => setRecenter((n) => n + 1)}
          style={({ pressed }) => [styles.recenter, pressed && styles.recenterPressed]}
        >
          <LocateFixed size={18} color={color.primary} strokeWidth={2.2} />
        </Pressable>
      </View>
      <RouteMomentBanner route={route} moment={moment} onMoment={onMoment} />
      <RouteStats route={route} />
    </Panel>
  );
}

/** The "viewing an earlier moment · Back to now" strip, shown when a timeline point is picked. */
export function RouteMomentBanner({ route, moment, onMoment }: { route: RouteData; moment: number | null; onMoment: (i: number | null) => void }) {
  const picked = moment != null ? route.events[moment] : undefined;
  if (!picked) return null;
  return (
    <Pressable accessibilityRole="button" onPress={() => onMoment(null)} style={styles.moment}>
      <History size={14} color="#fff" strokeWidth={2.2} />
      <Text variant="caption" weight="semibold" tone="inverse" style={styles.flex} numberOfLines={1}>
        {istTime(new Date(picked.at).toISOString())} · {picked.text}
      </Text>
      <View style={styles.now}>
        <Text variant="caption" weight="bold">
          Back to now
        </Text>
      </View>
    </Pressable>
  );
}

/** The headline figures: Walked, Outside, Stops, No signal. */
export function RouteStats({ route }: { route: RouteData }) {
  const { stats } = route;
  return (
    <PanelRow first>
      <Fact label="Walked" value={km(stats?.distanceM ?? 0)} />
      <Fact label="Outside" value={duration(stats?.outsideMinutes ?? 0)} warn={(stats?.outsideMinutes ?? 0) >= 1} />
      <Fact label="Stops" value={String(stats?.stops.length ?? 0)} />
      <Fact label="No signal" value={String(stats?.gaps.length ?? 0)} warn={(stats?.gaps.length ?? 0) > 0} />
    </PanelRow>
  );
}

/** The timeline of events (the scrolling part). `moment` is the picked event's index. */
export function RouteTimeline({ route, moment, onMoment }: { route: RouteData; moment: number | null; onMoment: (i: number | null) => void }) {
  const { points, events, ready } = route;
  const picked = moment != null ? events[moment] : undefined;
  if (points.length <= 1 && ready) {
    return (
      <PanelRow>
        <Text variant="caption" tone="muted">
          No path yet beyond the check-in point.
        </Text>
      </PanelRow>
    );
  }
  return (
    <>
      {events.map((e, i) => {
        const active = picked === e;
        const Icon = ICON[e.kind];
        return (
          <Pressable
            key={`${e.kind}-${e.at}-${i}`}
            accessibilityRole="button"
            onPress={() => onMoment(active ? null : i)}
            style={({ pressed }) => [styles.event, active && styles.eventActive, pressed && styles.pressed]}
          >
            <View style={[styles.icon, { backgroundColor: TONE[e.kind] }]}>
              <Icon size={13} color="#fff" strokeWidth={2.2} />
            </View>
            <View style={styles.flex}>
              <Text variant="label" weight="medium">
                {e.text}
              </Text>
              <Text variant="caption" tone="muted">
                {istTime(new Date(e.at).toISOString())}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </>
  );
}

/**
 * The route's numbers and timeline without a map of its own, for a screen whose map
 * already draws the path (the Live map). `moment` is the picked event's index.
 */
export function RouteDetails({ route, moment, onMoment }: { route: RouteData; moment: number | null; onMoment: (i: number | null) => void }) {
  return (
    <>
      <RouteMomentBanner route={route} moment={moment} onMoment={onMoment} />
      <RouteStats route={route} />
      <RouteTimeline route={route} moment={moment} onMoment={onMoment} />
    </>
  );
}

function Fact({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <View style={styles.fact}>
      <Text variant="caption" tone="muted">
        {label}
      </Text>
      <Text variant="label" weight="bold" tone="inherit" style={{ color: warn ? MAP_COLOR.outside : color.foreground }}>
        {value}
      </Text>
    </View>
  );
}

const ICON: Record<RouteEvent["kind"], typeof LogIn> = {
  in: LogIn,
  out: LogOut,
  now: Navigation2,
  left: MapPinOff,
  back: ShieldCheck,
  stop: Timer,
  gap: WifiOff,
  sos: Siren,
  sos_end: Siren,
};

const TONE: Record<RouteEvent["kind"], string> = {
  in: "#059669",
  out: "#1e293b",
  now: "#2563eb",
  left: "#f59e0b",
  back: "#10b981",
  stop: "#64748b",
  gap: "#e11d48",
  sos: "#dc2626",
  sos_end: "#f87171",
};

const styles = StyleSheet.create({
  map: { height: 300, overflow: "hidden" },
  recenter: {
    position: "absolute",
    right: space[3],
    bottom: space[3],
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: color.card,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  recenterPressed: { opacity: 0.7 },
  flex: { flex: 1, minWidth: 0 },
  fact: { flex: 1, minWidth: 0, gap: 2 },
  moment: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[2],
    margin: space[3],
    marginBottom: 0,
    paddingVertical: space[1],
    paddingLeft: space[3],
    paddingRight: space[1],
    borderRadius: radius.lg,
    backgroundColor: "#0f172a",
  },
  now: { paddingHorizontal: space[2], paddingVertical: 4, borderRadius: 999, backgroundColor: "#fff" },
  event: { flexDirection: "row", alignItems: "center", gap: space[3], paddingHorizontal: space[4], paddingVertical: space[2] },
  eventActive: { backgroundColor: "#e0f2fe" },
  icon: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.6 },
});
