import { CameraView, useCameraPermissions } from "expo-camera";
import { File } from "expo-file-system";
import { Image } from "expo-image";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Camera as CameraIcon, RotateCcw, X } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Animated, Easing, Linking, Platform, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Path } from "react-native-svg";

import type { CaptureReason } from "@/lib/dp";
import { SELFIE, findFaces, warmFaceFinder, type FoundFace } from "@/lib/face";
import { uploadProfilePhoto } from "@/lib/profile-photo";
import { radius, space } from "@/theme/tokens";

import { Text } from "./text";

/**
 * The profile-photo camera, in the manner of the Aadhaar face capture: the front
 * camera, live, with a face circle. The ring goes green only while one face is in the
 * middle of the circle and close enough; only then can the photo be taken. The photo
 * is shown back in the circle to keep or retake. There is no gallery: the point is a
 * face taken there and then.
 *
 * Light enough for any phone, and for Expo Go: a few times a second the camera takes
 * a small still (see pickSize), it is shrunk to 96 pixels, and a small JavaScript
 * face finder (pico, lib/face) says where the face is. Nothing native beyond expo-camera and
 * expo-image-manipulator, no tracking of eyes or mouth.
 *
 * The photo kept is the last still in which the face was right, so what is saved is a
 * face that was in the circle. It is mirrored, as the preview showed it; a square
 * around the face is kept at 640 px and the website stores it as a small WebP.
 *
 * Loaded lazily (profile-photo-host.tsx), and only on a build that has the camera.
 */

const GREEN = "#22c55e";
const SCRIM = "rgba(6, 10, 20, 0.74)";
const OUT = 640;
/** The still the face is looked for in: small, since decoding it is part of each look. */
const PROBE = 96;
/** A look starts at most this often; a slow phone simply looks less often. */
const CYCLE_MS = 250;
/** And never back to back, so the preview and the buttons always get a turn. */
const PAUSE_MS = 60;
/** A still in which the face was right, kept this long for the shutter. */
const FRESH_MS = 2500;
/** After the camera says it is ready (or changes size), before the first still. */
const SETTLE_MS = 700;
/** Looks in a row without the face before the ring stops being green: no flicker. */
const LOST = 2;

const LEAD: Record<CaptureReason, string> = {
  first: "Add a live photo, so the office can see who is on duty.",
  checkin: "Take your profile photo first. You can check in or out as soon as it is saved.",
  change: "Take a new profile photo.",
};

/** What the ring is saying. */
type Fit = "none" | "many" | "far" | "near" | "off" | "ok";
const HINT: Record<Fit, string> = {
  none: "Look at the camera and fit your face in the circle.",
  many: "Only you in the photo, please.",
  far: "Move a little closer.",
  near: "Move back a little.",
  off: "Bring your face to the middle of the circle.",
  ok: "Hold still, and take the photo.",
};

/** The photo to keep: shown from its file, sent as its bytes. */
type Shot = { uri: string; base64: string };

/** A still that has served its purpose: off the phone, so looking for minutes fills nothing. */
function drop(uri: string) {
  try {
    new File(uri).delete();
  } catch {
    // Already gone, or the cache was cleared: nothing to do.
  }
}

/** Native image memory, given back now rather than whenever the garbage collector runs. */
function free(...refs: unknown[]) {
  for (const ref of refs) {
    try {
      (ref as { release?: () => void }).release?.();
    } catch {
      // Released already.
    }
  }
}
/** A still in which the face was right: where it is, and the face as fractions of it. */
type Good = { uri: string; face: FoundFace; at: number };

/** Where the camera's picture is on screen. */
type Box = { x: number; y: number; w: number; h: number };

/**
 * How a face found in a still sits in the circle. The camera view is given the
 * still's own shape (see `box`), so the preview fills it exactly however the platform
 * scales it, and a fraction of the still is the same fraction of the box.
 */
function fitOf(faces: FoundFace[], box: Box, cx: number, cy: number, r: number): Fit {
  if (faces.length === 0) return "none";
  const main = faces.reduce((a, b) => (b.size > a.size ? b : a));
  // A face far smaller than the main one is someone in the background: allowed.
  if (faces.some((f) => f !== main && f.size > main.size * 0.6)) return "many";
  const fx = box.x + main.x * box.w;
  const fy = box.y + main.y * box.h;
  const side = main.size * box.w;
  if (side < r * 0.8) return "far";
  if (side > r * 1.9) return "near";
  if (Math.hypot(fx - cx, fy - cy) > r * 0.3) return "off";
  return "ok";
}

/**
 * A small still: what makes the camera light. Each look takes a photo, and its cost
 * (taking, encoding, then decoding it to shrink) grows with its pixels; the face
 * finder itself takes milliseconds. A profile photo is never shown larger than about
 * 200 pixels and is stored at 480, so a small still is plenty.
 *
 * Android: the smallest 4:3 size from 640 wide (usually 640x480, a third of a
 * megapixel); it sets the still only, the preview stays sharp. iOS: 1280x720, since
 * there it sets the preview too and 640x480 would look soft (and the default, the
 * full 12 MP, is what made each look slow).
 */
function pickSize(sizes: string[]): string | undefined {
  if (Platform.OS === "ios") return sizes.includes("1280x720") ? "1280x720" : sizes.includes("640x480") ? "640x480" : undefined;
  const parsed = sizes
    .map((s) => {
      const m = /^(\d+)x(\d+)$/.exec(s);
      return m ? { s, w: Math.max(+m[1]!, +m[2]!), h: Math.min(+m[1]!, +m[2]!) } : null;
    })
    .filter((x): x is { s: string; w: number; h: number } => !!x && Math.abs(x.w / x.h - 4 / 3) < 0.02);
  const fit = parsed.filter((x) => x.w >= 640).sort((a, b) => a.w - b.w)[0];
  return (fit ?? parsed.sort((a, b) => b.w - a.w)[0])?.s;
}

export default function ProfilePhotoCamera({
  reason,
  onClose,
  onSaved,
}: {
  reason: CaptureReason;
  onClose: () => void;
  onSaved: (key: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [view, setView] = useState({ w: width, h: height });
  const [cameraReady, setCameraReady] = useState(false);
  // iOS: 1280x720 from the very first frame, so the camera is never reconfigured while
  // it is taking a still (a still caught mid-reconfiguration can crash the app). Android
  // chooses from what the phone offers, once, then waits for the camera to settle.
  const [pictureSize, setPictureSize] = useState<string | undefined>(Platform.OS === "ios" ? "1280x720" : undefined);
  const [sized, setSized] = useState(Platform.OS !== "android");
  const sizeAsked = useRef(false);
  const [fit, setFit] = useState<Fit>("none");
  const [busy, setBusy] = useState<"shooting" | "saving" | null>(null);
  const [shot, setShot] = useState<Shot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const good = useRef<Good | null>(null);
  // The still being taken right now, if any, and the order to stop looking: the camera is
  // only ever taken away (the photo shown, the screen closed) once no still is in flight.
  const inflight = useRef<Promise<unknown> | null>(null);
  const halt = useRef(false);
  // A new round of looking (after a shot that could not be made).
  const [round, setRound] = useState(0);

  // The circle: centred across, a little above the middle, so the buttons have room.
  const r = Math.min(view.w * 0.37, 165);
  const cx = view.w / 2;
  const cy = Math.max(insets.top + 150 + r, view.h * 0.42);
  const ready = fit === "ok";

  // The camera view has the still's own shape (tall: height over width), so on every
  // platform the preview fills it exactly, neither cropped nor letterboxed, and a point
  // of the still is the same point on screen. Android takes 4:3 stills; iOS 16:9 at
  // 1280x720, else 4:3. Centred on the circle, full width.
  const tall = (() => {
    const m = pictureSize ? /^(\d+)x(\d+)$/.exec(pictureSize) : null;
    if (m) return Math.max(+m[1]!, +m[2]!) / Math.min(+m[1]!, +m[2]!);
    return 4 / 3;
  })();
  const box = useMemo<Box>(() => ({ x: 0, y: cy - (view.w * tall) / 2, w: view.w, h: view.w * tall }), [cy, view.w, tall]);
  // The loop reads the geometry from here rather than restarting when it changes: a
  // restart while a still was in flight is how two stills could overlap.
  const geom = useRef({ box, cx, cy, r });
  useEffect(() => {
    geom.current = { box, cx, cy, r };
  }, [box, cx, cy, r]);

  // The face finder's cascade is unpacked once; do it while the camera starts.
  useEffect(() => {
    const t = setTimeout(warmFaceFinder, 0);
    return () => clearTimeout(t);
  }, []);

  const onReady = () => {
    setCameraReady(true);
    if (Platform.OS !== "android" || sizeAsked.current) return;
    sizeAsked.current = true;
    void camera.current
      ?.getAvailablePictureSizesAsync()
      .then((sizes) => {
        const size = pickSize(sizes);
        setPictureSize(size);
        // The camera reconfigures for the new size; give it time before the first still.
        setTimeout(() => setSized(true), size ? SETTLE_MS : 0);
      })
      .catch(() => setSized(true));
  };

  /** Stop looking, and wait (a little at most) for a still in flight to finish. */
  const quiesce = async () => {
    halt.current = true;
    await Promise.race([inflight.current ?? Promise.resolve(), new Promise((done) => setTimeout(done, 2000))]);
  };

  // The kept still is a file in the cache; take it away with the screen.
  useEffect(
    () => () => {
      halt.current = true;
      if (good.current) drop(good.current.uri);
    },
    [],
  );

  // Looking for the face: a quick still, shrunk, searched; again, until the photo is taken.
  const looking = cameraReady && sized && !shot && !!permission?.granted;
  useEffect(() => {
    if (!looking) return;
    halt.current = false;
    let alive = true;
    let misses = 0;
    let shown = "none" as Fit;
    const show = (next: Fit) => {
      if (next !== shown) {
        shown = next;
        setFit(next);
      }
    };
    const stopped = () => !alive || halt.current;
    void (async () => {
      // A previous loop's still, if one is still in flight, finishes first; then the
      // camera gets a moment after "ready" before it is asked for anything.
      await (inflight.current ?? Promise.resolve());
      await new Promise((done) => setTimeout(done, SETTLE_MS));
      let failures = 0;
      while (!stopped()) {
        const started = Date.now();
        try {
          const capture = camera.current?.takePictureAsync({ quality: 0.7, shutterSound: false });
          if (!capture) break;
          inflight.current = capture.then(
            () => undefined,
            () => undefined,
          );
          const pic = await capture;
          inflight.current = null;
          if (!pic) break;
          if (stopped()) {
            drop(pic.uri);
            break;
          }
          const ctx = ImageManipulator.manipulate(pic.uri).resize({ width: PROBE });
          const small = await ctx.renderAsync();
          const probe = await small.saveAsync({ format: SaveFormat.JPEG, compress: 0.7, base64: true });
          free(ctx, small);
          drop(probe.uri);
          if (stopped() || !probe.base64) {
            drop(pic.uri);
            break;
          }
          const { faces } = findFaces(probe.base64, SELFIE);
          const g = geom.current;
          const next = fitOf(faces, g.box, g.cx, g.cy, g.r);
          if (next === "ok") {
            misses = 0;
            // The newest good still is kept for the shutter; the one before it is not needed.
            if (good.current) drop(good.current.uri);
            good.current = { uri: pic.uri, face: faces.reduce((a, b) => (b.size > a.size ? b : a)), at: Date.now() };
            show("ok");
          } else {
            drop(pic.uri);
            if (shown === "ok" && ++misses < LOST) {
              // One look without it is not enough to take the green away.
            } else {
              show(next);
            }
          }
          failures = 0;
        } catch {
          // A still that failed (the camera busy or still starting): look again, slower.
          inflight.current = null;
          failures++;
        }
        const pause = failures ? Math.min(2000, 400 * failures) : Math.max(PAUSE_MS, CYCLE_MS - (Date.now() - started));
        await new Promise((done) => setTimeout(done, pause));
      }
    })();
    return () => {
      alive = false;
    };
  }, [looking, round]);

  const take = async () => {
    const g = good.current;
    if (!ready || busy || !g || Date.now() - g.at > FRESH_MS) return;
    setBusy("shooting");
    setError(null);
    // The camera goes away when the photo is shown: never while a still is in flight.
    await quiesce();
    try {
      // The still in which the face was right, upright, with a square around the face.
      const full = await ImageManipulator.manipulate(g.uri).renderAsync();
      const W = full.width;
      const H = full.height;
      const side = Math.min(W, H, g.face.size * W * 1.9);
      const fx = g.face.x * W;
      const fy = g.face.y * H;
      const x0 = Math.max(0, Math.min(W - side, fx - side / 2));
      const y0 = Math.max(0, Math.min(H - side, fy - side / 2 - g.face.size * W * 0.08));
      // No bigger than the still gives: blowing it up adds bytes, not detail.
      const out = Math.min(OUT, Math.round(side));
      const square = await ImageManipulator.manipulate(full)
        .crop({ originX: Math.round(x0), originY: Math.round(y0), width: Math.round(side), height: Math.round(side) })
        .resize({ width: out, height: out })
        .renderAsync();
      const saved = await square.saveAsync({ format: SaveFormat.JPEG, compress: 0.82, base64: true });
      free(full, square);
      if (!saved.base64) throw new Error("no bytes");
      setShot({ uri: saved.uri, base64: saved.base64 });
    } catch {
      setError("The photo could not be taken. Try again.");
      // Not taken: look again.
      good.current = null;
      setFit("none");
      setRound((n) => n + 1);
    } finally {
      setBusy(null);
    }
  };

  // Closing waits for a still in flight too, so the camera is never pulled from under it.
  const close = async () => {
    await quiesce();
    onClose();
  };

  const retake = () => {
    if (good.current) drop(good.current.uri);
    good.current = null;
    setShot(null);
    setError(null);
    setFit("none");
  };

  const use = async () => {
    if (!shot || busy) return;
    setBusy("saving");
    setError(null);
    const result = await uploadProfilePhoto(shot.base64);
    setBusy(null);
    if (result.ok) onSaved(result.key);
    else setError(result.error);
  };

  const granted = permission?.granted;

  return (
    <View style={styles.root} onLayout={(e) => setView({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {granted && !shot ? (
        <CameraView
          ref={camera}
          // The still's own shape, centred on the circle: see `box`.
          style={[styles.camera, { left: box.x, top: box.y, width: box.w, height: box.h }]}
          facing="front"
          mirror
          animateShutter={false}
          ratio="4:3"
          pictureSize={pictureSize}
          onCameraReady={onReady}
          onMountError={() => setError("The camera could not start. Close this and try again.")}
        />
      ) : null}

      {granted ? (
        <>
          {/* The scrim with the face-shaped hole, and the ring. */}
          <Svg width={view.w} height={view.h} style={StyleSheet.absoluteFill} pointerEvents="none">
            <Path
              d={`M0 0H${view.w}V${view.h}H0Z M${cx - r} ${cy} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0Z`}
              fill={shot ? "#060a14" : SCRIM}
              fillRule="evenodd"
            />
            {ready || shot ? <Circle cx={cx} cy={cy} r={r + 3} stroke={GREEN} strokeWidth={5} fill="none" /> : null}
          </Svg>
          {!ready && !shot ? <SearchingRing cx={cx} cy={cy} r={r + 3} /> : null}
          {shot ? (
            <Image source={{ uri: shot.uri }} style={[styles.shot, { left: cx - r, top: cy - r, width: 2 * r, height: 2 * r, borderRadius: r }]} contentFit="cover" />
          ) : null}
        </>
      ) : null}

      {/* Top: close, and what this is for. */}
      <View style={[styles.top, { paddingTop: insets.top + space[2] }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} onPress={() => void close()} style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
          <X size={22} color="#fff" strokeWidth={2.2} />
        </Pressable>
        <Text variant="title" weight="bold" tone="inverse" style={styles.center}>
          Profile photo
        </Text>
        <Text variant="label" tone="inverse" style={[styles.center, styles.soft]}>
          {LEAD[reason]}
        </Text>
      </View>

      {!permission ? null : !granted ? (
        <View style={styles.ask}>
          <CameraIcon size={40} color="#fff" strokeWidth={1.8} />
          <Text variant="label" tone="inverse" style={styles.center}>
            NBSS needs the camera to take your profile photo. Nothing else uses it.
          </Text>
          {permission.canAskAgain ? (
            <Action label="Allow camera" onPress={() => void requestPermission()} primary />
          ) : (
            <Action label="Open settings" onPress={() => void Linking.openSettings()} primary />
          )}
        </View>
      ) : (
        <View style={[styles.bottom, { top: cy + r + space[5], paddingBottom: insets.bottom + space[5] }]}>
          <Text variant="label" weight="semibold" tone="inverse" style={styles.center}>
            {shot ? "Is your face clear and in the circle?" : HINT[fit]}
          </Text>
          {error ? (
            <Text variant="caption" weight="semibold" style={[styles.center, styles.error]}>
              {error}
            </Text>
          ) : null}
          <View style={styles.flex} />
          {shot ? (
            <View style={styles.row}>
              <Action label="Retake" icon={RotateCcw} onPress={retake} disabled={busy === "saving"} />
              <Action label={busy === "saving" ? "Saving…" : "Use this photo"} onPress={() => void use()} primary busy={busy === "saving"} />
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Take the photo"
              accessibilityState={{ disabled: !ready || !!busy }}
              disabled={!ready || !!busy}
              onPress={() => void take()}
              style={({ pressed }) => [styles.shutter, { borderColor: ready ? GREEN : "rgba(255,255,255,0.35)" }, pressed && styles.pressed]}
            >
              <View style={[styles.shutterDot, { backgroundColor: ready ? "#fff" : "rgba(255,255,255,0.35)" }]}>
                {busy === "shooting" ? <ActivityIndicator color="#0f172a" /> : null}
              </View>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

/** The dashed ring, turning, while no face is right in the circle yet. */
function SearchingRing({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  const [spin] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 2400, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [spin]);
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  const size = 2 * r + 8;
  return (
    <Animated.View pointerEvents="none" style={[styles.ring, { left: cx - size / 2, top: cy - size / 2, width: size, height: size, transform: [{ rotate }] }]}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(255,255,255,0.7)" strokeWidth={4} strokeDasharray="14 10" strokeLinecap="round" fill="none" />
      </Svg>
    </Animated.View>
  );
}

function Action({
  label,
  onPress,
  primary,
  disabled,
  busy,
  icon: Icon,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  busy?: boolean;
  icon?: typeof X;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [styles.action, primary ? styles.actionPrimary : styles.actionQuiet, (pressed || disabled) && styles.pressed]}
    >
      {busy ? <ActivityIndicator color="#fff" /> : Icon ? <Icon size={18} color="#fff" strokeWidth={2.2} /> : null}
      <Text variant="label" weight="bold" tone="inverse">
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#060a14" },
  camera: { position: "absolute" },
  top: { position: "absolute", left: 0, right: 0, top: 0, paddingHorizontal: space[5], gap: space[1.5] },
  close: {
    alignSelf: "flex-start",
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.14)",
    marginBottom: space[1],
  },
  center: { textAlign: "center" },
  soft: { opacity: 0.8 },
  error: { color: "#fca5a5" },
  flex: { flex: 1 },
  shot: { position: "absolute" },
  ring: { position: "absolute" },
  ask: { position: "absolute", left: space[6], right: space[6], top: "34%", alignItems: "center", gap: space[4] },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: space[5], alignItems: "center", gap: space[2] },
  row: { flexDirection: "row", gap: space[3], alignSelf: "stretch" },
  shutter: { width: 78, height: 78, borderRadius: 39, borderWidth: 4, alignItems: "center", justifyContent: "center" },
  shutterDot: { width: 60, height: 60, borderRadius: 30, alignItems: "center", justifyContent: "center" },
  action: {
    flex: 1,
    minHeight: 52,
    borderRadius: radius.lg,
    flexDirection: "row",
    gap: space[2],
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space[4],
  },
  actionPrimary: { backgroundColor: "#16a34a" },
  actionQuiet: { backgroundColor: "rgba(255,255,255,0.14)" },
  pressed: { opacity: 0.6 },
});
