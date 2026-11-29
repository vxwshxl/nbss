import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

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
 * Whether this build can take the photo: the camera and the image tools are native
 * modules, so a build made before they were added has neither, and the app must not
 * ask for (or insist on) a photo it cannot take. On the web there is no camera step
 * at all: the photo is a phone thing.
 */
export function cameraSupported(): boolean {
  if (Platform.OS === "web") return false;
  return requireOptionalNativeModule("ExpoCamera") != null && requireOptionalNativeModule("ExpoImageManipulator") != null;
}

export type UploadResult = { ok: true; key: string } | { ok: false; error: string };

/** Sends a squared photo (a file uri from the camera) to the website. */
export async function uploadProfilePhoto(uri: string, type: "image/webp" | "image/jpeg"): Promise<UploadResult> {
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

/** Who has a photo, and under which key: `{ <profile id>: <key> }`. Null when it could not be read. */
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

/** The address a photo is read from. The key is its version: a new photo is a new address. */
export function photoUrl(id: string, key: string): string {
  return `${WEB_URL}/api/profile/photo/${id}?v=${encodeURIComponent(key)}`;
}
