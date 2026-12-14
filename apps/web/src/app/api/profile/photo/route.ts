import { NextResponse } from "next/server";

import { currentSession } from "@/lib/auth";
import { deleteObject, putObject } from "@/lib/r2";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * A worker's profile photo (DP), taken live in the phone app and stored here.
 *
 * The app has no cookies, so it sends its Supabase session as a bearer token,
 * which `currentSession` reads as it does a cookie. The phone has already
 * framed and sent a square photo; this re-encodes it to a small WebP — one
 * size, heavily compressed, EXIF stripped — so the bucket never holds a
 * ten-megabyte original. Each photo gets its own key, named for the person (see
 * photoKey), and the one it replaces is deleted, so a person never has more than one face
 * stored. A new key per photo is also the cache version: every avatar URL
 * carries it, so a changed face is a new URL and an old one can be cached for
 * as long as the browser likes. The key is written onto `profiles.photo_key`,
 * which is in the realtime publication, so the console and the app see the new
 * face the moment it lands.
 *
 * Deliberately phone-only: there is no console form that posts here. A live
 * photo is the point — a face the office can trust is the person on the ground,
 * not a picture chosen from a gallery.
 *
 * Someone signed in with Google already has that photo (`profiles.avatar_url`).
 * A live photo replaces it on screen, and DELETE puts the Google one back. A
 * photo, once there, is only ever replaced: DELETE is refused when there is no
 * Google photo to fall back to, so nobody ends up with none.
 *
 * POST   /api/profile/photo   body: multipart `photo`, or image bytes (webp/jpeg/png)
 *   → { ok: true, key } or { ok: false, error }
 * DELETE /api/profile/photo   → { ok: true } (back to the Google photo) or { ok: false, error }
 */
export const dynamic = "force-dynamic";

/** The stored face: one square, small enough to send on a weak signal. */
const SIZE = 480;
/** Anything larger than this arriving is a mistake or abuse, not a photo. */
const MAX_BYTES = 12 * 1024 * 1024;

/**
 * Where a photo is kept: named for the person, as they sign in (name and mobile, which
 * no two accounts share), so the bucket reads like the staff list:
 * `profiles/vee-6000013904-20261129-154912.webp`. A client has no mobile and signs in
 * with Google: their email stands in. The date and time make each photo its own file,
 * which is what tells every screen the face has changed (one name, overwritten, would
 * keep showing the old face from caches for up to a year); the one it replaces is
 * deleted, so a person never has more than one.
 */
function photoKey(p: { id: string; full_name: string; phone: string | null; email: string | null }): string {
  const slug = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const who = slug(p.full_name) || "person";
  const reach = p.phone?.replace(/\D/g, "") || slug(p.email?.split("@")[0] ?? "") || p.id.slice(0, 8);
  const at = new Date()
    .toLocaleString("sv-SE", { timeZone: "Asia/Kolkata", hour12: false })
    .replace(/\D/g, "")
    .replace(/^(\d{8})(\d{6})$/, "$1-$2");
  // NBSS's folder in the shared SecurityERP bucket.
  return `nbss/profiles/${who}-${reach}-${at}.webp`;
}

export async function POST(req: Request) {
  const session = await currentSession();
  if (!session) {
    return NextResponse.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  }
  // The app sends a multipart form (React Native's FormData carries a file by its
  // uri); raw image bytes are accepted too, for scripts and tests.
  const type = req.headers.get("content-type") ?? "";
  let raw: Buffer;
  if (/^multipart\/form-data/i.test(type)) {
    const file = (await req.formData().catch(() => null))?.get("photo");
    if (!file || typeof file === "string" || !/^image\/(webp|jpe?g|png)$/i.test(file.type)) {
      return NextResponse.json({ ok: false, error: "Send the photo as an image." }, { status: 415 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ ok: false, error: "That photo is too large." }, { status: 413 });
    }
    raw = Buffer.from(await file.arrayBuffer());
  } else if (/^image\/(webp|jpe?g|png)$/i.test(type)) {
    raw = Buffer.from(await req.arrayBuffer());
  } else {
    return NextResponse.json({ ok: false, error: "Send the photo as an image." }, { status: 415 });
  }

  if (raw.byteLength === 0) {
    return NextResponse.json({ ok: false, error: "The photo was empty." }, { status: 400 });
  }
  if (raw.byteLength > MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "That photo is too large." }, { status: 413 });
  }

  let webp: Buffer;
  try {
    const sharp = (await import("sharp")).default;
    webp = await sharp(raw, { failOn: "none" })
      .rotate() // honour the EXIF orientation, then drop the metadata below
      .resize(SIZE, SIZE, { fit: "cover", position: "attention" })
      .webp({ quality: 72, effort: 4 })
      .toBuffer();
  } catch {
    return NextResponse.json({ ok: false, error: "That image could not be read." }, { status: 400 });
  }

  // The real account, never an impersonated one: a developer viewing the console
  // as a guard is not that guard standing in front of a camera.
  const id = session.realProfile.id;
  const key = photoKey(session.realProfile);
  try {
    await putObject(key, webp, "image/webp");
  } catch {
    return NextResponse.json({ ok: false, error: "The photo could not be saved. Try again." }, { status: 502 });
  }

  // The admin client, not the caller's session: a worker's own RLS does not let
  // them write their profile, and we have already proven who they are above.
  const db = supabaseAdmin();
  const { data: before } = await db.from("profiles").select("photo_key").eq("id", id).maybeSingle();
  const { error } = await db.from("profiles").update({ photo_key: key }).eq("id", id);
  if (error) {
    await deleteObject(key);
    return NextResponse.json({ ok: false, error: "The photo was saved but not recorded. Try again." }, { status: 502 });
  }
  if (before?.photo_key && before.photo_key !== key) await deleteObject(before.photo_key);

  return NextResponse.json({ ok: true, key });
}

export async function DELETE() {
  const session = await currentSession();
  if (!session) {
    return NextResponse.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  }
  const id = session.realProfile.id;
  const db = supabaseAdmin();
  const { data: row } = await db.from("profiles").select("photo_key, avatar_url").eq("id", id).maybeSingle();
  if (!row?.avatar_url) {
    // Never empty: without a Google photo to show, the live photo stays until replaced.
    return NextResponse.json({ ok: false, error: "There is no Google photo to go back to. Take a new photo instead." }, { status: 409 });
  }
  if (!row.photo_key) return NextResponse.json({ ok: true });
  const { error } = await db.from("profiles").update({ photo_key: null }).eq("id", id);
  if (error) return NextResponse.json({ ok: false, error: "Could not switch photos. Try again." }, { status: 502 });
  await deleteObject(row.photo_key);
  return NextResponse.json({ ok: true });
}
