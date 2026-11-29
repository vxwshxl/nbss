import { CameraView, useCameraPermissions } from "expo-camera";
import { Image } from "expo-image";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Camera as CameraIcon, RotateCcw, X } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Easing, Linking, Platform, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Path } from "react-native-svg";

import type { CaptureReason } from "@/lib/dp";
import { uploadProfilePhoto } from "@/lib/profile-photo";
import { radius, space } from "@/theme/tokens";

import { Text } from "./text";

/**
 * The profile-photo camera: the front camera, live, with a face circle in the manner
 * of the Aadhaar face capture. The ring turns while the camera settles and goes solid
 * green once it is steady; only then can the photo be taken. The photo is shown back
 * in the circle to keep or retake. There is no gallery: the point is a face taken
 * there and then.
 *
 * What is kept is the square under the circle (a little wider, for hair and chin),
 * 640 px, WebP on Android and JPEG on iOS; the website shrinks it again.
 *
 * Loaded lazily (profile-photo-host.tsx), and only on a build that has the camera:
 * importing expo-camera on one that does not would fail as the module loads.
 */

const GREEN = "#22c55e";
const SCRIM = "rgba(6, 10, 20, 0.74)";
/** From the camera being ready to the ring going green: long enough to hold still. */
const SETTLE_MS = 1200;
/** Around the circle, how much more of the picture is kept. */
const MARGIN = 1.12;
const OUT = 640;

const LEAD: Record<CaptureReason, string> = {
  first: "Add a live photo, so the office can see who is on duty.",
  checkin: "Take your profile photo first. You can check in or out as soon as it is saved.",
  change: "Take a new profile photo.",
};

type Shot = { uri: string; type: "image/webp" | "image/jpeg" };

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
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<"shooting" | "saving" | null>(null);
  const [shot, setShot] = useState<Shot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (settle.current) clearTimeout(settle.current);
  }, []);

  // The circle: centred across, a little above the middle, so the buttons have room.
  const r = Math.min(view.w * 0.37, 165);
  const cx = view.w / 2;
  const cy = Math.max(insets.top + 150 + r, view.h * 0.42);

  const onReady = () => {
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => setReady(true), SETTLE_MS);
  };

  const take = async () => {
    if (!camera.current || !ready || busy) return;
    setBusy("shooting");
    setError(null);
    try {
      const pic = await camera.current.takePictureAsync({ quality: 0.85, shutterSound: false });
      if (!pic) throw new Error("no picture");
      // The preview fills the screen ("cover"), so one screen point is 1/s picture pixels.
      const s = Math.max(view.w / pic.width, view.h / pic.height);
      const side = Math.min(pic.width, pic.height, ((2 * r) / s) * MARGIN);
      const centreX = pic.width / 2 + (cx - view.w / 2) / s;
      const centreY = pic.height / 2 + (cy - view.h / 2) / s;
      const originX = Math.max(0, Math.min(pic.width - side, centreX - side / 2));
      const originY = Math.max(0, Math.min(pic.height - side, centreY - side / 2));
      const image = await ImageManipulator.manipulate(pic.uri)
        .crop({ originX: Math.round(originX), originY: Math.round(originY), width: Math.round(side), height: Math.round(side) })
        .resize({ width: OUT, height: OUT })
        .renderAsync();
      const webp = Platform.OS === "android";
      const saved = await image.saveAsync({ format: webp ? SaveFormat.WEBP : SaveFormat.JPEG, compress: 0.72 });
      setShot({ uri: saved.uri, type: webp ? "image/webp" : "image/jpeg" });
    } catch {
      setError("The photo could not be taken. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const retake = () => {
    setShot(null);
    setError(null);
    setReady(false);
  };

  const use = async () => {
    if (!shot || busy) return;
    setBusy("saving");
    setError(null);
    const result = await uploadProfilePhoto(shot.uri, shot.type);
    setBusy(null);
    if (result.ok) onSaved(result.key);
    else setError(result.error);
  };

  const granted = permission?.granted;

  return (
    <View style={styles.root} onLayout={(e) => setView({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {granted && !shot ? (
        <CameraView ref={camera} style={StyleSheet.absoluteFill} facing="front" animateShutter={false} onCameraReady={onReady} />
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
          {!ready && !shot ? <SettlingRing cx={cx} cy={cy} r={r + 3} /> : null}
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
            {shot ? "Is your face clear and in the circle?" : ready ? "Hold still, and take the photo." : "Look at the camera and fit your face in the circle."}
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

/** The dashed ring, turning, while the camera settles. */
function SettlingRing({ cx, cy, r }: { cx: number; cy: number; r: number }) {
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
