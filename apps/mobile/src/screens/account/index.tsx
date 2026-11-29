import { LinearGradient } from "expo-linear-gradient";
import * as WebBrowser from "expo-web-browser";
import { useFocusEffect } from "expo-router";
import { CalendarCheck, Camera, LogOut, Mail, Phone, UserX } from "lucide-react-native";
import { useCallback, useState } from "react";
import { Alert, Linking, Pressable, StyleSheet, View } from "react-native";

import { roleLabel } from "@nbss/shared/identity";

import { Avatar } from "@/components/avatar";
import { Button } from "@/components/button";
import { showDialog } from "@/components/dialog";
import { LocationPinCard } from "@/components/location-pin-card";
import { PhotoViewer } from "@/components/photo-viewer";
import { Panel, PanelRow } from "@/components/panel";
import { PermissionsPanel } from "@/components/permissions-panel";
import { Screen } from "@/components/screen";
import { Text } from "@/components/text";
import { photoOf, useAuth } from "@/lib/auth";
import { useDpGate, useDpSource } from "@/lib/dp";
import { APP_VERSION_NAME, WEB_URL } from "@/lib/config";
import { gradient, radius, space } from "@/theme/tokens";

/**
 * Me: who you are and how to reach you (one green card), "Pin my location" with its
 * map, whether the phone is set up (SOS alerts among the permissions), and the way out.
 */
export function Account() {
  const { profile, session, signOut, loading } = useAuth();
  const { supported, hasPhoto, needsPhoto, canRestoreGoogle, restoreGoogle, openCapture } = useDpGate();
  // Your photo full size, as anyone's is on the website; changing it is a button under it.
  const dp = useDpSource(profile?.id);
  const googleUri = profile?.avatar_url ?? photoOf(session);
  const mySource = dp ?? (googleUri ? { uri: googleUri } : null);
  const [viewing, setViewing] = useState(false);
  // Tapping your photo: a new live one; or, while a live one replaces a Google photo,
  // the choice of going back to Google. Never "remove": a photo is only replaced.
  const changePhoto = () => {
    const backToGoogle = {
      text: "Use my Google photo",
      onPress: () =>
        void restoreGoogle().then((error) => {
          if (error) showDialog("Could not switch photos", error);
        }),
    };
    // A build without the camera: it cannot take one, but can still go back to Google.
    if (!supported) {
      showDialog(
        "Profile photo",
        "Update NBSS from the Play Store to take a live photo with the camera.",
        canRestoreGoogle ? [{ text: "Close", style: "cancel" }, backToGoogle] : undefined,
      );
      return;
    }
    if (!canRestoreGoogle) {
      openCapture(hasPhoto ? "change" : "first");
      return;
    }
    showDialog("Profile photo", "Take a new photo with the camera, or go back to your Google account's photo.", [
      { text: "Cancel", style: "cancel" },
      backToGoogle,
      { text: "Take a new photo", onPress: () => openCapture("change") },
    ]);
  };
  // Opening Me without a profile photo brings the camera up again (it can be closed).
  useFocusEffect(
    useCallback(() => {
      if (needsPhoto) openCapture("first");
    }, [needsPhoto, openCapture]),
  );
  const joined = profile?.joined_at
    ? new Date(profile.joined_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
    : null;

  return (
    <Screen contentStyle={styles.body} topInset={false} bottomInset={false}>
      {/* Who you are and how to reach you, all in the one card, so the page has room for the map below. */}
      <LinearGradient colors={gradient.strong} start={gradient.start} end={gradient.end} style={styles.hero}>
        <View style={styles.heroRing} />
        <View style={styles.heroTop}>
          {/* Your live profile photo: tap to take it, or a new one (a build with the camera only). */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={mySource ? "View your profile photo" : "Take your profile photo"}
            disabled={!profile}
            onPress={() => (mySource ? setViewing(true) : changePhoto())}
            style={({ pressed }) => pressed && { opacity: 0.75 }}
          >
            <Avatar name={profile?.full_name ?? "?"} id={profile?.id} uri={profile?.avatar_url ?? photoOf(session)} size={68} />
            {profile ? (
              <View style={styles.camBadge}>
                <Camera size={13} color="#ffffff" strokeWidth={2.4} />
              </View>
            ) : null}
          </Pressable>
          <PhotoViewer
            source={mySource}
            name={profile?.full_name ?? ""}
            sub={profile?.employee_code}
            visible={viewing}
            onClose={() => setViewing(false)}
            action={{ label: "Change photo", icon: Camera, onPress: changePhoto }}
          />
          <View style={styles.heroText}>
            <Text variant="title" weight="bold" tone="inherit" style={styles.white} numberOfLines={2}>
              {profile?.full_name ?? "-"}
            </Text>
            <View style={styles.badges}>
              <View style={styles.badge}>
                <Text variant="caption" weight="bold" tone="inherit" style={styles.white}>
                  {profile?.employee_code ?? "-"}
                </Text>
              </View>
              <View style={[styles.badge, styles.badgeSoft]}>
                <Text variant="caption" weight="semibold" tone="inherit" style={styles.white}>
                  {profile ? roleLabel(profile.role, profile.trade) : "-"}
                </Text>
              </View>
            </View>
          </View>
        </View>
        <View style={styles.facts}>
          <Fact icon={Phone} value={profile?.phone ?? "No phone given"} />
          <Fact icon={Mail} value={profile?.email ?? "No email given"} />
          {joined && <Fact icon={CalendarCheck} value={`Joined ${joined}`} />}
        </View>
      </LinearGradient>

      {/* No profile photo yet: checking in and out waits for it. */}
      {needsPhoto && (
        <Panel tone="amber" icon={Camera} title="Add your profile photo" subtitle="Needed before you check in or out" bare>
          <PanelRow first>
            <Text variant="label" style={styles.flex}>
              A live photo with the camera, so the office can see who is on duty.
            </Text>
          </PanelRow>
          <PanelRow>
            <View style={styles.flex}>
              <Button label="Take photo" icon={Camera} fullWidth onPress={() => openCapture("first")} />
            </View>
          </PanelRow>
        </Panel>
      )}

      {/* Guards, housekeepers and supervisors at a site that is hard to find send where they stand. */}
      {profile && profile.role !== "client" && <LocationPinCard />}

      {/* Anyone who carries the SOS button needs location, as a guard does. */}
      <PermissionsPanel location={profile?.role !== "client"} />

      <Button label="Sign out" variant="outline" icon={LogOut} fullWidth loading={loading} onPress={() => void signOut()} />

      {/* Google Play requires an in-app way to ask for the account to be deleted. */}
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          Alert.alert(
            "Delete your account?",
            "NBSS deletes your account and its personal information within 30 days of confirming it is you. Records the law requires us to keep (attendance, invoices) are kept for that period. Send the request by email, or read what is deleted first.",
            [
              { text: "Cancel", style: "cancel" },
              { text: "What is deleted", onPress: () => void WebBrowser.openBrowserAsync(`${WEB_URL}/delete-account`) },
              {
                text: "Email the request",
                style: "destructive",
                onPress: () => {
                  const body = [
                    "Please delete my NBSS Kokrajhar app account.",
                    "",
                    `Name: ${profile?.full_name ?? ""}`,
                    `Employee code: ${profile?.employee_code ?? ""}`,
                    `Email: ${profile?.email ?? ""}`,
                    `Phone: ${profile?.phone ?? ""}`,
                  ].join("\n");
                  void Linking.openURL(`mailto:support@nbsskokrajhar.com?subject=${encodeURIComponent("Delete my account")}&body=${encodeURIComponent(body)}`).catch(() =>
                    WebBrowser.openBrowserAsync(`${WEB_URL}/delete-account`),
                  );
                },
              },
            ],
          )
        }
        style={({ pressed }) => [styles.delete, pressed && { opacity: 0.6 }]}
      >
        <UserX size={16} color="#b91c1c" strokeWidth={2} />
        <Text variant="label" weight="semibold" tone="danger">
          Delete my account
        </Text>
      </Pressable>

      <View style={styles.legal}>
        <LegalLink label="Terms" path="/terms-and-conditions" />
        <Text variant="caption" tone="muted">
          ·
        </Text>
        <LegalLink label="Privacy" path="/privacy-policy" />
      </View>
      <Text variant="caption" tone="muted" style={styles.version}>
        Version {APP_VERSION_NAME}
      </Text>
    </Screen>
  );
}

/** The website's own page, in the in-app browser, so the person comes straight back. */
function LegalLink({ label, path }: { label: string; path: string }) {
  return (
    <Pressable accessibilityRole="link" hitSlop={8} onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}${path}`)}>
      <Text variant="caption" weight="medium" tone="muted">
        {label}
      </Text>
    </Pressable>
  );
}

function Fact({ icon: Icon, value }: { icon: typeof Phone; value: string }) {
  return (
    <View style={styles.fact}>
      <Icon size={15} color="rgba(255,255,255,0.85)" strokeWidth={2} />
      <Text variant="label" weight="medium" tone="inherit" style={[styles.white, styles.factText]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  delete: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space[2], paddingVertical: space[2] },
  body: { gap: space[4], paddingTop: space[4], paddingBottom: 120 },
  hero: { gap: space[4], padding: space[5], borderRadius: radius["2xl"], overflow: "hidden" },
  heroTop: { flexDirection: "row", alignItems: "center", gap: space[4] },
  facts: { gap: space[2], paddingTop: space[3], borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(255,255,255,0.25)" },
  fact: { flexDirection: "row", alignItems: "center", gap: space[2.5] },
  factText: { flex: 1, minWidth: 0 },
  heroRing: { position: "absolute", right: -40, top: -50, width: 180, height: 180, borderRadius: 90, backgroundColor: "rgba(255,255,255,0.08)" },
  heroText: { flex: 1, minWidth: 0, gap: space[2] },
  white: { color: "#ffffff" },
  flex: { flex: 1, minWidth: 0 },
  camBadge: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#16a34a",
    borderWidth: 2,
    borderColor: "#ffffff",
  },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: space[2] },
  badge: { paddingHorizontal: space[2.5], paddingVertical: 3, borderRadius: radius.full, backgroundColor: "rgba(255,255,255,0.22)" },
  badgeSoft: { backgroundColor: "rgba(255,255,255,0.12)" },
  legal: { flexDirection: "row", justifyContent: "center", alignItems: "center", gap: space[2] },
  version: { textAlign: "center", opacity: 0.7, marginTop: space[2] },
});
