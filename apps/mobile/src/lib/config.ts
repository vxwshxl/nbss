import { isRunningInExpoGo } from "expo";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { Platform } from "react-native";

/**
 * The two values the app cannot work without, read back out of the manifest that
 * app.config.ts put them into.
 *
 * Thrown rather than defaulted. A build that shipped without a Supabase URL
 * should fail at the first screen with a sentence explaining why, not sign
 * somebody in against nothing and produce a blank duty screen at a gate.
 */
function required(name: string, value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(
      `${name} is missing from the app config. Run \`pnpm env:link\` at the repository root so apps/mobile/.env points at the shared .env, then restart the bundler.`,
    );
  }
  return value;
}

const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;

export const SUPABASE_URL = required("supabaseUrl", extra.supabaseUrl);
export const SUPABASE_PUBLISHABLE_KEY = required(
  "supabasePublishableKey",
  extra.supabasePublishableKey,
);

/**
 * The website, for the sign-in endpoints and the assistant. Empty when not configured.
 *
 * In development the .env says `http://localhost:3000`, which on a phone means the
 * phone itself. When that is the case and the app was loaded from a dev server
 * (Expo Go or a dev build), the computer's address that Expo already knows
 * (`hostUri`, e.g. 192.168.1.20:8081) is put in its place, keeping the website's
 * port. A real address (https://…) is left exactly as it is.
 */
function webUrl(): string {
  const raw = typeof extra.webUrl === "string" ? extra.webUrl.replace(/\/+$/, "") : "";
  if (!raw) return "";
  try {
    const url = new URL(raw);
    const devHost = Constants.expoConfig?.hostUri?.split(":")[0];
    if ((url.hostname === "localhost" || url.hostname === "127.0.0.1") && devHost && devHost !== "localhost") {
      url.hostname = devHost;
      return url.toString().replace(/\/+$/, "");
    }
  } catch {
    // Not a URL we can read: use it as given.
  }
  return raw;
}

export const WEB_URL = webUrl();

/**
 * The installed build: the number Android compares (versionCode), or null in Expo Go
 * and the browser preview, which are not installed builds. The update screen compares
 * it with the release the office publishes in App updates.
 */
export const APP_BUILD: number | null = (() => {
  // Expo Go reports its own build number, not this app's.
  if (isRunningInExpoGo()) return null;
  const n = Number(Application.nativeBuildVersion);
  return Number.isInteger(n) && n > 0 ? n : null;
})();

/**
 * "1.0.0 (24)": the version and the build. Sent with each phone's report, so the
 * console can count phones by build, and used as the marker on a position so a
 * trail can name its source.
 */
export const APP_VERSION = `${Constants.expoConfig?.version ?? "0.0.0"} (${
  // Expo Go and the browser preview have no build of this app: they say what they are,
  // so the console shows a test app, not "build 23 or older" (@nbss/shared/app-version).
  APP_BUILD ?? (isRunningInExpoGo() ? "Expo Go" : Platform.OS === "web" ? "web" : "dev")
})`;

/** Just the version name, e.g. "1.3.0", for the footer under a screen. From app.config, so it is never hardcoded. */
export const APP_VERSION_NAME = Constants.expoConfig?.version ?? "0.0.0";

/**
 * Google Maps, for the browser preview (the native maps read it from the
 * manifest that app.config.ts writes). Public by design and restricted by
 * referrer and Android package in Google Cloud.
 */
export const GOOGLE_MAPS_KEY = typeof extra.googleMapsKey === "string" ? extra.googleMapsKey : "";
