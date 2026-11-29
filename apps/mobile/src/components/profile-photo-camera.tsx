import { Image } from "expo-image";
import { Camera as CameraIcon, RotateCcw, X } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Animated, Easing, Linking, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Path } from "react-native-svg";
import { Camera, CommonResolutions, useCameraDevice, useCameraPermission, usePhotoOutput, type CameraRef } from "react-native-vision-camera";
import {
  createFaceDetectorOutput,
  createImageFaceDetector,
  transformFacesToPreviewCoordinates,
  type Face,
} from "react-native-vision-camera-face-detector";

import type { CaptureReason } from "@/lib/dp";
import { uploadProfilePhoto } from "@/lib/profile-photo";
import { radius, space } from "@/theme/tokens";

import { Text } from "./text";

/**
 * The profile-photo camera, in the manner of the Aadhaar face capture: the front
 * camera, live, with a face circle. Google's ML Kit looks at the preview, on the
 * phone, and the ring goes green only while exactly one face is in the middle of the
 * circle, close enough and looking straight at the camera; only then can the photo
 * be taken. The photo is shown back in the circle to keep or retake. There is no
 * gallery: the point is a face taken there and then.
 *
 * Built for cheap phones: detection runs natively on small preview frames in ML Kit's
 * fast mode (frames it cannot keep up with are dropped, the preview is never held up),
 * and the screen re-renders only when what it says changes, not on every frame.
 *
 * The photo is kept as the preview showed it, mirrored like a selfie. Its face is found
 * again in the photo itself and a square around it kept, 640 px; the website stores it
 * as a small WebP.
 *
 * Loaded lazily (profile-photo-host.tsx), and only on a build that has the camera:
 * importing VisionCamera or the detector on one that does not would fail as they load.
 */

const GREEN = "#22c55e";
const SCRIM = "rgba(6, 10, 20, 0.74)";
const OUT = 640;
/** Frames in a row a face must be right (or wrong) for before the ring changes: no flicker. */
const STEADY = 2;
const LOST = 3;

const LEAD: Record<CaptureReason, string> = {
  first: "Add a live photo, so the office can see who is on duty.",
  checkin: "Take your profile photo first. You can check in or out as soon as it is saved.",
  change: "Take a new profile photo.",
};

/** What the ring is saying. */
type Fit = "none" | "many" | "far" | "near" | "off" | "turn" | "ok";
const HINT: Record<Fit, string> = {
  none: "Look at the camera and fit your face in the circle.",
  many: "Only you in the photo, please.",
  far: "Move a little closer.",
  near: "Move back a little.",
  off: "Bring your face to the middle of the circle.",
  turn: "Look straight at the camera.",
  ok: "Hold still, and take the photo.",
};

type Shot = { uri: string };

/**
 * Where the detector's results go. One camera screen is open at a time, and it sets
 * this while it is mounted; the native output is made once and calls through here.
 */
let listener: ((faces: Face[]) => void) | null = null;

/** How a detected face (in screen points) sits in the circle. */
function fitOf(faces: Face[], cx: number, cy: number, r: number): Fit {
  if (faces.length === 0) return "none";
  if (faces.length > 1) {
    // A second face far smaller than the first is someone in the background: allowed.
    const sizes = faces.map((f) => f.bounds.width).sort((a, b) => b - a);
    if (sizes[1]! > sizes[0]! * 0.6) return "many";
  }
  const face = faces.reduce((a, b) => (b.bounds.width > a.bounds.width ? b : a));
  const { x, y, width, height } = face.bounds;
  const fx = x + width / 2;
  const fy = y + height / 2;
  if (width < r * 0.85) return "far";
  if (width > r * 1.9) return "near";
  if (Math.hypot(fx - cx, fy - cy) > r * 0.28) return "off";
  if (Math.abs(face.yawAngle) > 18 || Math.abs(face.rollAngle) > 15 || Math.abs(face.pitchAngle) > 20) return "turn";
  return "ok";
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
  const permission = useCameraPermission();
  const device = useCameraDevice("front");
  const camera = useRef<CameraRef | null>(null);
  const [view, setView] = useState({ w: width, h: height });
  const [fit, setFit] = useState<Fit>("none");
  const [busy, setBusy] = useState<"shooting" | "saving" | null>(null);
  const [shot, setShot] = useState<Shot | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The circle: centred across, a little above the middle, so the buttons have room.
  const r = Math.min(view.w * 0.37, 165);
  const cx = view.w / 2;
  const cy = Math.max(insets.top + 150 + r, view.h * 0.42);
  const ready = fit === "ok";

  // The detector calls back with every frame it reads. What it says is folded into
  // `fit` here, and state changes only when that changes (after a few frames agree).
  const circle = useRef({ cx, cy, r });
  const streak = useRef<{ fit: Fit; count: number; shown: Fit }>({ fit: "none", count: 0, shown: "none" });
  useEffect(() => {
    circle.current = { cx, cy, r };
  }, [cx, cy, r]);
  useEffect(() => {
    listener = (faces) => {
      const cam = camera.current;
      if (!cam?.preview) return;
      const inView = faces.length ? transformFacesToPreviewCoordinates(faces, cam) : faces;
      const c = circle.current;
      const next = fitOf(inView, c.cx, c.cy, c.r);
      const s = streak.current;
      s.count = next === s.fit ? s.count + 1 : 1;
      s.fit = next;
      // Green needs STEADY frames in a row; leaving green needs LOST, so a single
      // missed frame on a slow phone does not blink the ring.
      const needed = next === "ok" ? STEADY : s.shown === "ok" ? LOST : 1;
      if (s.count >= needed && s.shown !== next) {
        s.shown = next;
        setFit(next);
      }
    };
    return () => {
      listener = null;
    };
  }, []);

  // Made once: the detector runs natively on small preview frames, fast mode.
  const detector = useMemo(
    () =>
      createFaceDetectorOutput({
        performanceMode: "fast",
        cameraFacing: "front",
        mirrorMode: "auto",
        autoMode: true,
        outputResolution: "preview",
        minFaceSize: 0.15,
        onFacesDetected: (faces) => listener?.(faces),
        onError: () => undefined,
      }),
    [],
  );
  const photoOutput = usePhotoOutput({ targetResolution: CommonResolutions.HD_4_3, qualityPrioritization: "speed", quality: 0.92 });
  const outputs = useMemo(() => [detector, photoOutput], [detector, photoOutput]);

  const take = async () => {
    if (!ready || busy) return;
    setBusy("shooting");
    setError(null);
    try {
      const photo = await photoOutput.capturePhoto({}, {});
      // Upright, and mirrored as the preview was: the photo looks as the person saw it.
      const image = await photo.toImageAsync();
      photo.dispose();
      // Find the face in the photo itself, and keep a square around it with room for
      // hair, chin and a little of the shoulders.
      const full = await image.saveToTemporaryFileAsync("jpg", 92);
      const faces = createImageFaceDetector({ performanceMode: "fast" }).detectFaces(`file://${full}`);
      const face = faces.length ? faces.reduce((a, b) => (b.bounds.width > a.bounds.width ? b : a)) : null;
      if (!face) {
        setError("Your face could not be seen clearly. Try again in better light.");
        return;
      }
      const side = Math.min(image.width, image.height, Math.max(face.bounds.width, face.bounds.height) * 1.9);
      const fx = face.bounds.x + face.bounds.width / 2;
      const fy = face.bounds.y + face.bounds.height / 2;
      const x0 = Math.max(0, Math.min(image.width - side, fx - side / 2));
      const y0 = Math.max(0, Math.min(image.height - side, fy - side / 2 - face.bounds.height * 0.08));
      const square = await image.cropAsync(Math.round(x0), Math.round(y0), Math.round(x0 + side), Math.round(y0 + side));
      const small = await square.resizeAsync(OUT, OUT);
      const path = await small.saveToTemporaryFileAsync("jpg", 82);
      setShot({ uri: `file://${path}` });
    } catch {
      setError("The photo could not be taken. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const retake = () => {
    setShot(null);
    setError(null);
    streak.current = { fit: "none", count: 0, shown: "none" };
    setFit("none");
  };

  const use = async () => {
    if (!shot || busy) return;
    setBusy("saving");
    setError(null);
    const result = await uploadProfilePhoto(shot.uri, "image/jpeg");
    setBusy(null);
    if (result.ok) onSaved(result.key);
    else setError(result.error);
  };

  const granted = permission.hasPermission;

  return (
    <View style={styles.root} onLayout={(e) => setView({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {granted && device ? (
        <Camera
          ref={camera}
          style={StyleSheet.absoluteFill}
          device={device}
          isActive={!shot}
          outputs={outputs}
          mirrorMode="auto"
          resizeMode="cover"
          onError={() => setError("The camera could not start. Close this and try again.")}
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
        <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} onPress={onClose} style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
          <X size={22} color="#fff" strokeWidth={2.2} />
        </Pressable>
        <Text variant="title" weight="bold" tone="inverse" style={styles.center}>
          Profile photo
        </Text>
        <Text variant="label" tone="inverse" style={[styles.center, styles.soft]}>
          {LEAD[reason]}
        </Text>
      </View>

      {!granted ? (
        <View style={styles.ask}>
          <CameraIcon size={40} color="#fff" strokeWidth={1.8} />
          <Text variant="label" tone="inverse" style={styles.center}>
            NBSS needs the camera to take your profile photo. Nothing else uses it.
          </Text>
          {permission.canRequestPermission ? (
            <Action label="Allow camera" onPress={() => void permission.requestPermission()} primary />
          ) : (
            <Action label="Open settings" onPress={() => void Linking.openSettings()} primary />
          )}
        </View>
      ) : !device ? (
        <View style={styles.ask}>
          <Text variant="label" tone="inverse" style={styles.center}>
            This phone has no front camera NBSS can use.
          </Text>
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
