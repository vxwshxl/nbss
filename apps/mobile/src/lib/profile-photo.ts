import { requireOptionalNativeModule } from "expo";
import { fetch as expoFetch } from "expo/fetch";
import { Platform } from "react-native";

import { fromBase64 } from "./base64";
import { WEB_URL } from "./config";
import { supabase } from "./supabase";

/**
 * The live profile photo (DP): taken in the app, stored by the website.
 *
 * The photo is taken with the camera there and then (never picked from a gallery),
 * squared and shrunk on the phone, and posted to the website's /api/profile/photo,
 * which re-encodes it to a small WebP, keeps it in the private bucket and writes its
 * key onto the profile. Everyone who can see the person then sees the face, on the
 * console and in the app, from /api/profile/photo/<id>.
 */

/**
 * Whether this build can take the photo. The camera (expo-camera) and the image tools
 * (expo-image-manipulator) are native modules, both in Expo Go and in builds from
 * 1.4.0; a build made before them has neither, and the app must not ask for (or
 * insist on) a photo it cannot take. Finding the face is plain JavaScript (lib/face),
 * so it needs nothing native. On the web there is no camera step: the photo is a
 * phone thing.
 */
export function cameraSupported(): boolean {
  if (Platform.OS === "web") return false;
  return requireOptionalNativeModule("ExpoCamera") != null && requireOptionalNativeModule("ExpoImageManipulator") != null;
}

/**
 * The camera permission, as the Me page and the console's guard card show it:
 * granted; denied (it can be asked again); blocked (only Settings can allow it now);
 * or unavailable (a build without the camera, or the web).
 */
export type CameraPermission = "granted" | "denied" | "blocked" | "unavailable";

/** expo-camera, loaded only on a build known to have it (it fails as it loads where it does not). */
function expoCamera(): typeof import("expo-camera") {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- see above
  return require("expo-camera") as typeof import("expo-camera");
}

export async function cameraPermission(): Promise<CameraPermission> {
  if (!cameraSupported()) return "unavailable";
  const p = await expoCamera().Camera.getCameraPermissionsAsync().catch(() => null);
  if (!p) return "denied";
  return p.granted ? "granted" : p.canAskAgain ? "denied" : "blocked";
}

/** Asks for the camera; true when it is allowed afterwards. */
export async function askCameraPermission(): Promise<boolean> {
  if (!cameraSupported()) return false;
  const p = await expoCamera().Camera.requestCameraPermissionsAsync().catch(() => null);
  return !!p?.granted;
}

export type UploadResult = { ok: true; key: string } | { ok: false; error: string };

/**
 * Sends a squared photo to the website, as the JPEG's own bytes (`image/jpeg`).
 *
 * Not a multipart form with a file `uri`, React Native's old way: Expo's fetch, which
 * is the app's `fetch` from SDK 58.1, does not read files named by uri, and refused the
 * request before it left the phone (which read as "No connection").
 */
export async function uploadProfilePhoto(jpegBase64: string): Promise<UploadResult> {
  if (!WEB_URL) return { ok: false, error: "The website address is not set, so the photo cannot be saved." };
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "Please sign in again." };
  try {
    // Expo's fetch by name, which takes the bytes as they are, whichever fetch is global.
    const res = await expoFetch(`${WEB_URL}/api/profile/photo`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "image/jpeg" },
      body: fromBase64(jpegBase64),
    });
    const json = (await res.json().catch(() => null)) as UploadResult | null;
    return json ?? { ok: false, error: `The website did not answer (${res.status}). Try again.` };
  } catch (err) {
    // In development, say what actually went wrong: "No connection" hid a code bug once.
    const detail = __DEV__ && err instanceof Error ? ` (${err.message})` : "";
    return { ok: false, error: `No connection. Try again when you have signal.${detail}` };
  }
}

/**
 * Back to the Google account's photo, in place of the live one. The website refuses
 * when there is no Google photo: a photo, once set, is only ever replaced.
 */
export async function restoreGooglePhoto(): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!WEB_URL) return { ok: false, error: "The website address is not set." };
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "Please sign in again." };
  try {
    const res = await fetch(`${WEB_URL}/api/profile/photo`, { method: "DELETE", headers: { authorization: `Bearer ${token}` } });
    const json = (await res.json().catch(() => null)) as { ok: true } | { ok: false; error: string } | null;
    return json ?? { ok: false, error: "The website did not answer. Try again." };
  } catch {
    return { ok: false, error: "No connection. Try again when you have signal." };
  }
}

/**
 * Who has a photo, and where: `{ <profile id>: <key or URL> }`. A live photo is its
 * bucket key; a Google photo is its https address. Null when it could not be read.
 */
export async function fetchPhotos(token: string): Promise<Record<string, string> | null> {
  if (!WEB_URL) return null;
  try {
    const res = await fetch(`${WEB_URL}/api/profile/photos`, { headers: { authorization: `Bearer ${token}` } });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; photos?: Record<string, string> } | null;
    return json?.ok && json.photos ? json.photos : null;
  } catch {
    return null;
  }
}

/**
 * Whether the signed-in person's live photo has gone from the bucket (deleted by
 * hand, say) while their profile still names it. Asking for it is what tells the
 * website, which then clears the key; true only on that answer, never on a failed
 * request, so a weak signal never counts as "no photo".
 */
export async function ownPhotoMissing(id: string, key: string): Promise<boolean> {
  if (!WEB_URL || isGooglePhoto(key)) return false;
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return false;
  try {
    // A fresh address each time, so no cache answers for the bucket.
    const res = await fetch(`${photoUrl(id, key)}&check=${Date.now()}`, { headers: { authorization: `Bearer ${token}` } });
    return res.status === 404 && res.headers.get("x-photo") === "missing";
  } catch {
    return false;
  }
}

/** A map value that is a Google photo's address rather than a live photo's key. */
export function isGooglePhoto(value: string): boolean {
  return value.startsWith("https://");
}

/** The address a live photo is read from. The key is its version: a new photo is a new address. */
export function photoUrl(id: string, key: string): string {
  return `${WEB_URL}/api/profile/photo/${id}?v=${encodeURIComponent(key)}`;
}
