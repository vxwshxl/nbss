import type { ExpoConfig, ConfigContext } from "expo/config";

/**
 * A dynamic config rather than app.json, for one reason: it can read the shared
 * .env at the repository root.
 *
 * There is exactly one .env in this repository, symlinked into each app by
 * `pnpm env:link`. Expo loads it when this file is evaluated, so the Supabase
 * details are read here under the names the web app already uses and passed into
 * `extra` — rather than duplicated as EXPO_PUBLIC_* copies that would then have to
 * be rotated twice. `src/lib/config.ts` reads them back out.
 *
 * Both values are safe to ship in a manifest. The URL is public, and the
 * publishable key is subject to row level security — which 0004 through 0007 are
 * what make true. The secret key is never read here and must never be.
 */

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SUPABASE_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
/**
 * The website, for the sign-in endpoints that need the server (turning an
 * employee code into its login). `EXPO_PUBLIC_WEB_URL` overrides it in
 * development, where the phone reaches the laptop by LAN address, not
 * localhost.
 */
const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? process.env.NEXT_PUBLIC_BASE_URL ?? "";
/** Google Maps (Maps SDK for Android and iOS). Expo Go on Android carries Google's own key; builds use this one. */
const GOOGLE_MAPS_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "NBSS Kokrajhar",
  slug: "nbss-operations",
  owner: "vxwshxl",
  scheme: "nbss",
  version: "1.5.4",
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  userInterfaceStyle: "light",

  ios: {
    bundleIdentifier: "com.nbss.okhrang",
    supportsTablet: false,
    infoPlist: {
      /**
       * Two strings, and iOS shows them at different moments. The "when in use"
       * prompt comes first; the "always" prompt comes later, and Apple will reject
       * a build whose wording does not explain why background access is needed.
       * Both say the same honest thing: tracking follows the shift.
       */
      NSLocationWhenInUseUsageDescription:
        "Your location is checked against your site's boundary so you can mark yourself present, and is shared with the control room while you are on duty.",
      NSLocationAlwaysAndWhenInUseUsageDescription:
        "While you are checked in, your location is shared with the control room so supervisors can see the site is covered and reach you if you raise an SOS. It stops the moment you check out.",
      NSLocationAlwaysUsageDescription:
        "While you are checked in, your location is shared with the control room. It stops the moment you check out.",
      NSCameraUsageDescription:
        "NBSS takes your profile photo live with the camera, so the control room can see who is on duty. It is used for nothing else.",

      UIBackgroundModes: ["location", "remote-notification", "fetch"],

      // An SOS must be able to break through Focus and Do Not Disturb. Time
      // Sensitive is the entitlement Apple grants for this; Critical Alerts needs a
      // separate application and is not assumed here.
      NSUserNotificationsUsageDescription:
        "SOS alerts from your site are delivered as time-sensitive notifications so they are not silenced.",
    },
    entitlements: {
      "com.apple.developer.usernotifications.time-sensitive": true,
    },
  },

  android: {
    package: "com.nbss.okhrang",
    // Firebase project nbss-kokrajhar (Cloud Messaging only). Not a secret: it
    // identifies the app to FCM; the private sending key lives in EAS, not here.
    googleServicesFile: "./google-services.json",
    adaptiveIcon: {
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
    permissions: [
      "ACCESS_COARSE_LOCATION",
      "ACCESS_FINE_LOCATION",
      // The one that makes tracking survive the screen going off. Android 11+
      // grants it only from the system settings screen, never from a dialog, so
      // the app has to walk the guard there — see src/lib/location.ts.
      "ACCESS_BACKGROUND_LOCATION",
      "FOREGROUND_SERVICE",
      "FOREGROUND_SERVICE_LOCATION",
      "POST_NOTIFICATIONS",
      // Lets the SOS alarm screen wake a dark phone rather than waiting for
      // someone to pick it up.
      "WAKE_LOCK",
      "VIBRATE",
      "RECEIVE_BOOT_COMPLETED",
      // Lets the app ask, in one tap, to be left out of battery optimisation:
      // the setting that decides whether tracking survives the app being closed.
      "REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
      // The live profile photo (Me, and before a first check-in). No gallery access:
      // the photo is taken there and then.
      "CAMERA",
    ],
    // Pulled in by libraries, used by nothing in the app, and each one a question in
    // Play review: drawing over other apps, shared storage (ignored on Android 13+
    // anyway), biometrics (secure-store's unused option) and DUMP. Taken out of the
    // merged manifest at build time.
    blockedPermissions: [
      "android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
      "android.permission.USE_BIOMETRIC",
      "android.permission.USE_FINGERPRINT",
      "android.permission.DUMP",
      // The camera library can record video; the app only takes a still photo.
      "android.permission.RECORD_AUDIO",
    ],
  },

  plugins: [
    "expo-router",
    [
      "expo-splash-screen",
      {
        image: "./assets/images/splash-icon.png",
        resizeMode: "contain",
        // The console's app background, not white — so a cold start does not flash a
        // brighter screen than the one it is about to show.
        backgroundColor: "#f3f4f5",
      },
    ],
    [
      "expo-location",
      {
        locationAlwaysAndWhenInUsePermission:
          "While you are checked in, your location is shared with the control room so supervisors can see the site is covered and reach you if you raise an SOS. It stops the moment you check out.",
        /**
         * Both of these are required for a trail that survives the app being
         * backgrounded. Without the foreground service, Android kills the task
         * within minutes and the map quietly goes stale — which looks exactly like
         * a guard who has gone home.
         */
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
    [
      "expo-notifications",
      {
        // Lets a silent push wake the app in the background (the tracking watchdog's
        // resume_tracking), on iOS as well as Android.
        enableBackgroundRemoteNotifications: true,
        icon: "./assets/images/notification-icon.png",
        color: "#B91C1C",
        // Bundled rather than fetched, because the alarm has to be audible on a
        // phone that has just been handed a push with no network left.
        sounds: [],
      },
    ],
    [
      "expo-build-properties",
      {
        // Android SDK levels are left to Expo: SDK 58's libraries need compileSdk 37,
        // and a pin here (36, from the MapLibre days) is what broke the first build.
        android: {
          // R8 on (Play flags apps under 25% obfuscated; deadline Feb 2027). Builds 8–11
          // had it on and closed within a second: R8 renamed WorkManager's Room database
          // (androidx.work.impl.WorkDatabase, which Room finds by name at run time:
          // "Failed to create an instance of class androidx.work.impl.WorkDatabase"). The
          // rules below keep WorkManager and every Room database whole. Resources are not
          // shrunk: notification icons and sounds are looked up by name.
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: false,
          // Phones only: the two ARM builds. x86 is for emulators, and leaving it out
          // takes tens of megabytes off an APK that guards download over WhatsApp onto
          // low-end phones (a Tecno Spark Go would not install the 125 MB one).
          // armeabi-v7a stays for Android Go phones that run 32-bit only.
          buildArchs: ["arm64-v8a", "armeabi-v7a"],
          extraProguardRules: [
            // WorkManager (background location uploads) and Room, which find classes by name.
            "-keep class androidx.work.** { *; }",
            "-keep class androidx.room.** { *; }",
            "-keep class * extends androidx.room.RoomDatabase { *; }",
            "-keep class **_Impl { *; }",
            "-keep class androidx.startup.** { *; }",
            // The map and SVG views are small and reached by name; React Native, Expo and
            // the rest ship their own keep rules, and keeping them whole would leave most of
            // the app unobfuscated, which is what Play measures.
            "-keep class com.rnmaps.** { *; }",
            "-keep class com.horcrux.svg.** { *; }",
          ].join("\n"),
        },
        ios: {
          deploymentTarget: "16.4",
          useFrameworks: "static",
        },
      },
    ],
    "expo-secure-store",
    "expo-task-manager",
    [
      "expo-camera",
      {
        cameraPermission:
          "NBSS takes your profile photo live with the camera, so the control room can see who is on duty. It is used for nothing else.",
        // A still photo only: no microphone permission on either platform.
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    // Google Maps on Android: the key is written into AndroidManifest.xml at prebuild
    // (plugins/with-android-maps-key.js explains why not react-native-maps' own plugin).
    // The same key the console uses, restricted to this package in Google Cloud.
    ["./plugins/with-android-maps-key", { apiKey: GOOGLE_MAPS_KEY }],
  ],

  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },

  extra: {
    supabaseUrl: SUPABASE_URL,
    supabasePublishableKey: SUPABASE_PUBLISHABLE_KEY,
    webUrl: WEB_URL,
    googleMapsKey: GOOGLE_MAPS_KEY,
    // From `eas init` (Expo account vxwshxl, project nbss-operations). Never guess
    // it: a wrong projectId makes push tokens silently belong to another project.
    eas: { projectId: "0d44980c-9bc5-4aff-b18b-28568538db6c" },
  },
});
