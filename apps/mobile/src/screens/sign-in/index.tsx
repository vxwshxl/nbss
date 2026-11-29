import * as WebBrowser from "expo-web-browser";
import { LinearGradient } from "expo-linear-gradient";
import { AlertCircle, ArrowLeft, ArrowRight, Smartphone } from "lucide-react-native";
import { useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View, useWindowDimensions, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BrandLockup } from "@/components/brand-lockup";
import { GateScene } from "@/components/gate-scene";
import { GoogleG } from "@/components/google-button";
import { Nibo } from "@/components/nibo/nibo";
import { Text } from "@/components/text";
import { useLayout } from "@/hooks/use-breakpoint";
import { useAuth } from "@/lib/auth";
import { APP_VERSION_NAME, WEB_URL } from "@/lib/config";
import { color, font, gradient, radius, space } from "@/theme/tokens";

/**
 * The one sign-in for everybody, laid out as the website's /login is
 * (apps/web/src/app/login): the lockup, "Login", Google first (clients) and name and
 * mobile behind "Staff & guards", the gate at night along the foot.
 * The whole page fits one screen: the gate takes whatever height the form leaves,
 * and a short phone gets the smaller lockup and tighter spacing.
 *
 * Nobody picks a role; the profile decides where they land (app/index.tsx).
 */
export function SignIn() {
  const { isTablet } = useLayout();
  const insets = useSafeAreaInsets();
  const [staff, setStaff] = useState(false);
  const [bandH, setBandH] = useState(0);
  // The web's `max-height: 740px` step.
  const compact = useWindowDimensions().height < 740;

  const form = (
    <View style={styles.column}>
      <View style={styles.lockup}>
        <BrandLockup size={compact ? "md" : "xl"} />
      </View>
      <View style={[styles.body, compact && styles.tight]}>
        <View style={[styles.heading, compact && styles.headingTight]}>
          <Text weight="extrabold" style={styles.title}>
            Login
          </Text>
          {staff && (
            <Text variant="label" tone="muted" style={styles.centred}>
              With your name and mobile number, as the office has them.
            </Text>
          )}
        </View>
        {staff ? <WorkerForm onBack={() => setStaff(false)} /> : <GoogleStep onStaff={() => setStaff(true)} />}
      </View>
    </View>
  );

  // Privacy · Terms in a white strip with the same white above as below. On a phone it
  // sits just above the night band (as the website has it); the version rides the band.
  const foot = (
    <View style={styles.foot}>
      <FootLink label="Privacy" path="/privacy-policy" />
      <Dot />
      <FootLink label="Terms" path="/terms-and-conditions" />
    </View>
  );

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={[styles.fill, isTablet && styles.row]}>
        {isTablet && <NightPanel top={insets.top} />}
        <ScrollView
          style={[styles.fill, styles.page]}
          contentContainerStyle={[styles.scroll, { paddingTop: insets.top + (compact ? space[3] : space[6]) }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={[styles.centre, isTablet ? styles.grow : compact && styles.centreTight]}>{form}</View>
          {isTablet ? (
            <View style={[styles.footWrap, { paddingBottom: insets.bottom + space[4] }]}>
              {foot}
              <Text variant="caption" tone="muted" style={styles.version}>
                Version {APP_VERSION_NAME}
              </Text>
            </View>
          ) : (
            <>
              {/* Privacy · Terms on white, equal padding above and below, then the night band. */}
              {foot}
              {/* The picture fills the rest to the very bottom (no white below it), with the
                  version over the road in the near lane, as the website has the band. */}
              <View style={[styles.band, compact && styles.bandShort]} onLayout={(e) => setBandH(Math.round(e.nativeEvent.layout.height))}>
                {bandH > 0 && <GateScene height={bandH} style={styles.cover} />}
                {/* High in the night sky, like a line of stars. */}
                <Text variant="caption" tone="inverse" style={styles.versionOnBand}>
                  Version {APP_VERSION_NAME}
                </Text>
              </View>
            </>
          )}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

function GoogleStep({ onStaff }: { onStaff: () => void }) {
  const { signInWithGoogle, loading } = useAuth();
  const [error, setError] = useState<string | null>(null);

  return (
    <View style={styles.stack}>
      {error && <Alert>{error}</Alert>}
      <Pressable
        accessibilityRole="button"
        disabled={loading}
        onPress={() => {
          setError(null);
          void signInWithGoogle().then((r) => r.error && setError(r.error));
        }}
        style={({ pressed }) => [styles.google, pressed && styles.pressed]}
      >
        {loading ? <ActivityIndicator color={color.foreground} /> : <GoogleG />}
        <Text weight="semibold" style={styles.button15}>
          Sign in with Google
        </Text>
      </Pressable>

      <View style={styles.or}>
        <View style={styles.orLine} />
        <Text variant="caption" tone="muted">
          or
        </Text>
        <View style={styles.orLine} />
      </View>

      {/* The highlighted way in: most people here are guards and staff. */}
      <Pressable accessibilityRole="button" onPress={onStaff} style={({ pressed }) => [styles.submitWrap, styles.raised, pressed && styles.pressed]}>
        <LinearGradient colors={gradient.strong} start={gradient.start} end={gradient.end} style={[styles.submit, styles.tall]}>
          <Smartphone size={16} color={color.primaryForeground} strokeWidth={2} />
          <Text weight="semibold" tone="inherit" style={[styles.button15, { color: color.primaryForeground }]}>
            Staff & guards: name and mobile
          </Text>
        </LinearGradient>
      </Pressable>
    </View>
  );
}

/** Name and mobile, for everyone who works for NBSS. */
function WorkerForm({ onBack }: { onBack: () => void }) {
  const { signIn, loading } = useAuth();
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const mobileRef = useRef<TextInputInstance>(null);
  const [focus, setFocus] = useState<"name" | "mobile" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!name.trim()) return setError("Enter your name.");
    if (mobile.length !== 10) return setError("Enter your 10-digit mobile number.");
    setError(null);
    const result = await signIn(name, mobile);
    if (result.error) setError(result.error);
  };

  return (
    <View>
      <View style={styles.stack}>
        {error && <Alert>{error}</Alert>}

        <View style={styles.field}>
          <Text variant="label" weight="medium">
            Full name
          </Text>
          <Box focused={focus === "name"}>
            <TextInput
              value={name}
              onChangeText={(v) => {
                setName(v);
                setError(null);
              }}
              placeholderTextColor={color.mutedForeground}
              autoCapitalize="words"
              autoCorrect={false}
              spellCheck={false}
              autoComplete="name"
              textContentType="name"
              autoFocus
              // "Next" on the keyboard goes straight to the mobile.
              returnKeyType="next"
              blurOnSubmit={false}
              onSubmitEditing={() => mobileRef.current?.focus()}
              onFocus={() => setFocus("name")}
              onBlur={() => setFocus((f) => (f === "name" ? null : f))}
              style={styles.input}
            />
          </Box>
        </View>

        <View style={styles.field}>
          <Text variant="label" weight="medium">
            Mobile number
          </Text>
          <Box focused={focus === "mobile"}>
            <View style={styles.prefix}>
              <Text weight="semibold" tone="muted" style={styles.codeText}>
                +91
              </Text>
            </View>
            <TextInput
              ref={mobileRef}
              value={mobile}
              onChangeText={(v) => {
                setMobile(v.replace(/\D/g, "").slice(-10));
                setError(null);
              }}
              placeholderTextColor={color.mutedForeground}
              autoComplete="tel"
              textContentType="telephoneNumber"
              keyboardType="number-pad"
              maxLength={10}
              returnKeyType="go"
              onSubmitEditing={() => void submit()}
              onFocus={() => setFocus("mobile")}
              onBlur={() => setFocus((f) => (f === "mobile" ? null : f))}
              style={[styles.input, styles.codeText]}
            />
          </Box>
        </View>

        <Pressable
          accessibilityRole="button"
          disabled={loading}
          onPress={() => void submit()}
          style={({ pressed }) => [styles.submitWrap, loading && styles.inert, pressed && styles.pressed]}
        >
          <LinearGradient colors={gradient.strong} start={gradient.start} end={gradient.end} style={styles.submit}>
            {loading && <ActivityIndicator color={color.primaryForeground} size="small" />}
            <Text weight="semibold" tone="inherit" style={[styles.button15, { color: color.primaryForeground }]}>
              Sign in
            </Text>
            {!loading && <ArrowRight size={16} color={color.primaryForeground} strokeWidth={2.2} />}
          </LinearGradient>
        </Pressable>
      </View>

      <Pressable accessibilityRole="button" onPress={onBack} hitSlop={8} style={styles.back}>
        <ArrowLeft size={16} color={color.mutedForeground} strokeWidth={2} />
        <Text variant="label" weight="medium" tone="muted">
          Sign in with Google instead
        </Text>
      </Pressable>
    </View>
  );
}

/** An input's frame, with the website's focus ring: the border in ring colour and a soft halo. */
function Box({ focused, children }: { focused: boolean; children: React.ReactNode }) {
  return (
    <View style={[styles.halo, focused && styles.haloOn]}>
      <View style={[styles.box, focused && styles.boxOn]}>{children}</View>
    </View>
  );
}

function Alert({ children }: { children: React.ReactNode }) {
  return (
    <View style={styles.alert} accessibilityRole="alert">
      <AlertCircle size={16} color={color.destructive} style={styles.alertIcon} />
      <Text variant="label" tone="danger" style={styles.fill}>
        {children}
      </Text>
    </View>
  );
}

function FootLink({ label, path }: { label: string; path: string }) {
  return (
    <Pressable accessibilityRole="link" hitSlop={8} onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}${path}`)} style={styles.footItem}>
      <Text variant="caption" tone="muted">
        {label}
      </Text>
    </Pressable>
  );
}

function Dot() {
  return (
    <Text variant="caption" tone="muted" importantForAccessibility="no">
      ·
    </Text>
  );
}

/** The dark half on a tablet, the website's `lg` aside: the line, Nibo, the gate. */
function NightPanel({ top }: { top: number }) {
  return (
    <View style={styles.night}>
      <View style={[styles.nightCopy, { paddingTop: top + 64 }]}>
        <Text variant="label" weight="semibold" tone="inherit" style={styles.nightEyebrow}>
          On guard tonight
        </Text>
        <Text weight="extrabold" tone="inherit" style={styles.nightTitle}>
          Your safety, <Text weight="extrabold" tone="inherit" style={[styles.nightTitle, styles.nightEyebrow]}>our responsibility.</Text>
        </Text>
        <Text variant="bodyLarge" tone="inherit" style={styles.nightBody}>
          Attendance at the gate, live posts, SOS and your own site, all in one place.
        </Text>
      </View>
      <Nibo size={150} mood="wave" style={styles.nightNibo} />
      <GateScene height={300} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: "row" },
  page: { backgroundColor: color.background },
  scroll: { flexGrow: 1 },
  centre: { paddingHorizontal: space[5], paddingVertical: space[4] },
  centreTight: { paddingVertical: space[2] },
  grow: { flexGrow: 1, justifyContent: "center" },
  tight: { marginTop: space[5] },
  headingTight: { marginBottom: space[4] },
  // `max-w-[400px]`, centred.
  column: { width: "100%", maxWidth: 400, alignSelf: "center" },
  lockup: { alignItems: "center" },
  body: { marginTop: space[8] },
  heading: { alignItems: "center", gap: 6, marginBottom: 28 },
  // `font-display text-[32px] leading-tight font-extrabold tracking-[-0.025em]`.
  title: { fontSize: 32, lineHeight: 40, letterSpacing: -0.8, color: color.foreground },
  centred: { textAlign: "center" },
  stack: { gap: space[4] },
  button15: { fontSize: 15, lineHeight: 20 },
  pressed: { opacity: 0.85 },
  inert: { opacity: 0.8 },

  // `h-12 rounded-xl variant=outline shadow-sm`.
  google: {
    height: 48,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.background,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space[2],
    shadowColor: "#000",
    shadowOpacity: 0.06,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  or: { marginTop: space[2], flexDirection: "row", alignItems: "center", gap: space[3] },
  orLine: { flex: 1, height: 1, backgroundColor: color.border },

  field: { gap: space[2] },
  halo: { borderRadius: radius.xl + 3, padding: 3, margin: -3 },
  haloOn: { backgroundColor: "rgba(16,185,129,0.5)" },
  box: {
    height: 44,
    flexDirection: "row",
    alignItems: "stretch",
    overflow: "hidden",
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.background,
  },
  boxOn: { borderColor: color.ring },
  prefix: { justifyContent: "center", backgroundColor: color.muted, paddingHorizontal: 14 },
  codeText: { fontFamily: font.monoMedium, fontSize: 15, letterSpacing: 1 },
  input: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 14,
    paddingVertical: 0,
    fontSize: 15,
    color: color.foreground,
    fontFamily: font.regular,
    // The browser preview's own focus outline; the frame draws the ring.
    ...(Platform.OS === "web" ? ({ outlineWidth: 0, outlineStyle: "none" } as object) : null),
  },
  submitWrap: { marginTop: space[1], borderRadius: radius.xl, overflow: "hidden" },
  tall: { height: 48 },
  raised: { shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  submit: { height: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space[2] },
  back: { marginTop: space[5], flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start" },

  alert: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space[2],
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: "rgba(204,40,38,0.25)",
    backgroundColor: "rgba(204,40,38,0.05)",
    paddingHorizontal: space[3],
    paddingVertical: 10,
  },
  alertIcon: { marginTop: 2 },

  // `-mx-5 rounded-t-[28px] bg-[#06110d]`, the band at the foot.
  band: { flexGrow: 1, minHeight: 150, borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: "hidden", backgroundColor: "#06110d" },
  bandShort: { minHeight: 80 },
  cover: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  footWrap: { alignItems: "center", paddingTop: space[4], gap: space[2] },
  // Equal white above and below the Privacy · Terms row.
  foot: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space[2], paddingVertical: space[4] },
  version: { opacity: 0.7 },
  // High in the sky, top-centre of the night band.
  versionOnBand: { position: "absolute", left: 0, right: 0, top: space[3], textAlign: "center", opacity: 0.55 },
  footItem: { flexDirection: "row", alignItems: "center", gap: 4 },

  night: { flex: 1.1, backgroundColor: "#06110d", justifyContent: "space-between", overflow: "hidden" },
  nightCopy: { paddingHorizontal: 48, gap: space[4] },
  nightEyebrow: { color: "#6ee7b7" },
  nightTitle: { color: "#ffffff", fontSize: 48, lineHeight: 48, letterSpacing: -1.6 },
  nightBody: { color: "rgba(255,255,255,0.65)", maxWidth: 380 },
  nightNibo: { position: "absolute", top: 120, right: "9%" },
});
