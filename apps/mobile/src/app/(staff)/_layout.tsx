import { Splash } from "@/components/splash";
import { Redirect } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { CalendarClock, Radar, Siren, Users } from "lucide-react-native";
import { StyleSheet, type ColorValue } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useEffect } from "react";
import { AppState } from "react-native";

import { usesStaffApp } from "@nbss/shared/identity";

import { FloatingSos } from "@/components/floating-sos";
import { OnDutyFeed } from "@/components/on-duty-feed";
import { SosRinger } from "@/components/sos-ringer";
import { TopBar } from "@/components/top-bar";
import { Avatar } from "@/components/avatar";
import { photoOf, useAuth } from "@/lib/auth";
import { registerHandset } from "@/lib/device";
import { LiveFeedProvider } from "@/lib/live-feed";
import { ensureTracking } from "@/lib/keep-alive";
import { askForegroundOnce } from "@/lib/location";
import { registerForPush } from "@/lib/push";
import { color, font } from "@/theme/tokens";

type TabIcon = { color: ColorValue; size: number };

/**
 * Admins and supervisors.
 *
 * They carry the SOS button as guards do: held three seconds it raises an alert from
 * wherever they are, on duty or not, against the nearest site (raise_sos).
 *
 * Push is registered here as well as in the guard layout: staff are in the SOS fan-out
 * (`sos_recipients` in 0006 includes every active admin and supervisor, wherever they
 * are), so a supervisor without a registered device is a supervisor who never hears the
 * alarm.
 */
export default function StaffLayout() {
  const { session, role, profile } = useAuth();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!session) return;
    // The phone in Devices, as a guard's is; office phones are approved on sight (0023).
    void askForegroundOnce().then(() => registerHandset());
    void registerForPush();
    // Supervisors and field officers check in now (0082): on duty but not tracking (app
    // swiped away, phone restarted), start again, as the guard app does. For anyone not
    // checked in this does nothing.
    void ensureTracking();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void ensureTracking();
        // Re-report permissions on every return to the front, so a change made in
        // Settings (leaving the app) shows on the console's Devices page at once.
        void registerHandset();
      }
    });
    return () => sub.remove();
  }, [session]);

  if (session === undefined) return <Splash />;
  if (!session) return <Redirect href="/(auth)/sign-in" />;
  if (role && !usesStaffApp(role)) return <Redirect href="/" />;
  // A guard reliever has no roster or team of their own: the map, SOS and their account.
  const reliever = role === "guard_reliever";

  return (
    <LiveFeedProvider>
      {/* A supervisor's or field officer's position while checked in and the app is open. */}
      <OnDutyFeed />
      <Tabs
        screenOptions={{
          header: () => (
            <TopBar
              role={role ?? "supervisor"}
              name={profile?.full_name ?? "-"}
              account={false}
            />
          ),
          tabBarActiveTintColor: color.primary,
          tabBarInactiveTintColor: color.mutedForeground,
          tabBarStyle: {
            backgroundColor: color.card,
            borderTopColor: color.lineSoft,
            borderTopWidth: StyleSheet.hairlineWidth,
            height: 60 + insets.bottom,
            paddingBottom: insets.bottom + 8,
            paddingTop: 8,
          },
          // Room for the icon and a whole label, at any system font size (it was cut at the bottom).
          tabBarLabelStyle: { fontFamily: font.medium, fontSize: 12, lineHeight: 16 },
          sceneStyle: { backgroundColor: color.appBg },
        }}
      >
        {/* The office in a pocket: the map, SOS, today's duties, the guards, and the account. */}
        <Tabs.Screen
          name="live"
          options={{
            title: "Live",
            tabBarIcon: ({ color: c, size }: TabIcon) => (
              <Radar size={size} color={c as string} strokeWidth={2} />
            ),
          }}
        />
        <Tabs.Screen
          name="sos"
          options={{
            title: "SOS",
            tabBarIcon: ({ color: c, size }: TabIcon) => (
              <Siren size={size} color={c as string} strokeWidth={2} />
            ),
          }}
        />
        <Tabs.Screen
          name="today"
          options={{
            href: reliever ? null : undefined,
            title: "Today",
            tabBarIcon: ({ color: c, size }: TabIcon) => (
              <CalendarClock size={size} color={c as string} strokeWidth={2} />
            ),
          }}
        />
        <Tabs.Screen
          name="guards"
          options={{
            href: reliever ? null : undefined,
            title: "Guards",
            tabBarIcon: ({ color: c, size }: TabIcon) => (
              <Users size={size} color={c as string} strokeWidth={2} />
            ),
          }}
        />
        <Tabs.Screen
          name="me"
          options={{
            title: "Me",
            tabBarIcon: ({ focused, size }: TabIcon & { focused: boolean }) => (
              <Avatar
                name={profile?.full_name ?? "?"}
                id={profile?.id}
                uri={profile?.avatar_url ?? photoOf(session)}
                size={size}
                ring={focused ? color.primary : undefined}
              />
            ),
          }}
        />
      </Tabs>
      {/* The office can call for help too: the same button, held three seconds. */}
      <FloatingSos bottom={64 + insets.bottom + 14} staff />
      {/* Rings and calls out an SOS this person has not opened yet, whoever raised it. */}
      <SosRinger staff />
    </LiveFeedProvider>
  );
}
