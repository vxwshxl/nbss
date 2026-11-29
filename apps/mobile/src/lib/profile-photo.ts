import { PermissionsAndroid, Platform, TurboModuleRegistry } from "react-native";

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
 * Whether this build can take the photo. The camera (VisionCamera), the face detector
 * (ML Kit) and the image tools are native Nitro modules, so a build made before they
 * were added has none of them, and the app must not ask for (or insist on) a photo it
 * cannot take. On the web there is no camera step at all: the photo is a phone thing.
 *
 * Nitro's own JavaScript throws as it loads where its native half is missing, so its
 * TurboModule is looked up first (which does not throw), and Nitro is loaded only once
 * that is known to be there.
 */
let supported: boolean | null = null;
export function cameraSupported(): boolean {
  if (supported != null) return supported;
  supported = false;
  if (Platform.OS === "web" || TurboModuleRegistry.get("NitroModules") == null) return supported;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded only once its native half is known to exist
    const { NitroModules } = require("react-native-nitro-modules") as typeof import("react-native-nitro-modules");
    supported = ["CameraFactory", "FaceDetectorFactory", "ImageFactory"].every((name) => NitroModules.hasHybridObject(name));
  } catch {
    supported = false;
  }
  return supported;
}

/**
 * The camera permission, as the Me page and the console's guard card show it:
 * granted; denied (it can be asked again); blocked (only Settings can allow it now);
 * or unavailable (a build without the camera, or the web).
 */
export type CameraPermission = "granted" | "denied" | "blocked" | "unavailable";

/** Set when Android last answered "never ask again", which a plain check cannot see. */
let blockedOnAndroid = false;

export async function cameraPermission(): Promise<CameraPermission> {
  if (!cameraSupported()) return "unavailable";
  if (Platform.OS === "android") {
    const granted = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CAMERA).catch(() => false);
    if (granted) blockedOnAndroid = false;
    return granted ? "granted" : blockedOnAndroid ? "blocked" : "denied";
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- only on a build known to have the camera
  const { VisionCamera } = require("react-native-vision-camera") as typeof import("react-native-vision-camera");
  const status = VisionCamera.cameraPermissionStatus;
  return status === "authorized" ? "granted" : status === "not-determined" ? "denied" : "blocked";
}

/** Asks for the camera; true when it is allowed afterwards. */
export async function askCameraPermission(): Promise<boolean> {
  if (!cameraSupported()) return false;
  if (Platform.OS === "android") {
    const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA).catch(() => null);
    blockedOnAndroid = result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN;
    return result === PermissionsAndroid.RESULTS.GRANTED;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- only on a build known to have the camera
  const { VisionCamera } = require("react-native-vision-camera") as typeof import("react-native-vision-camera");
  return VisionCamera.requestCameraPermission();
}

export type UploadResult = { ok: true; key: string } | { ok: false; error: string };

/** Sends a squared photo (a file uri from the camera) to the website. */
export async function uploadProfilePhoto(uri: string, type: "image/webp" | "image/jpeg" = "image/jpeg"): Promise<UploadResult> {
  if (!WEB_URL) return { ok: false, error: "The website address is not set, so the photo cannot be saved." };
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "Please sign in again." };

  const form = new FormData();
  // React Native's FormData reads the file from its uri.
  form.append("photo", { uri, name: type === "image/webp" ? "dp.webp" : "dp.jpg", type } as unknown as Blob);
  try {
    const res = await fetch(`${WEB_URL}/api/profile/photo`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
    const json = (await res.json().catch(() => null)) as UploadResult | null;
    return json ?? { ok: false, error: "The website did not answer. Try again." };
  } catch {
    return { ok: false, error: "No connection. Try again when you have signal." };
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

/** A map value that is a Google photo's address rather than a live photo's key. */
export function isGooglePhoto(value: string): boolean {
  return value.startsWith("https://");
}

/** The address a live photo is read from. The key is its version: a new photo is a new address. */
export function photoUrl(id: string, key: string): string {
  return `${WEB_URL}/api/profile/photo/${id}?v=${encodeURIComponent(key)}`;
}
