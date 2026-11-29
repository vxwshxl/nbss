import { NextResponse } from "next/server";

import { currentProfile } from "@/lib/auth";
import { getObject, objectExists } from "@/lib/r2";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * A worker's profile photo, for an avatar anywhere it is shown — the console and
 * the app alike.
 *
 * The bucket is private, so the photo is never a bucket URL; it is read here,
 * for someone the system has already signed in, and streamed back. The app can
 * reach this too: it sends its Supabase session as a bearer token (expo-image
 * carries it as a header), which `currentProfile` reads as it does a cookie.
 *
 * Every photo has its own key, and callers put that key in the URL (`?v=`), so a
 * changed face is a new URL: the bytes behind any one URL never change, and the
 * browser (or the phone's disk cache) can keep them for good.
 *
 * GET /api/profile/photo/<profile id>?v=<photo key>   → image/webp
 */
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  // Signed in is enough: a DP is a work identity photo, shown wherever that
  // person's avatar already appears. It is never a client's Google photo, which
  // does not live in this bucket.
  const viewer = await currentProfile();
  if (!viewer) return new NextResponse("Please sign in again.", { status: 401 });

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new NextResponse("Not found", { status: 404 });

  const { data: profile } = await supabaseAdmin()
    .from("profiles")
    .select("photo_key")
    .eq("id", id)
    .maybeSingle();
  if (!profile?.photo_key) return new NextResponse("No photo", { status: 404 });

  const object = await getObject(profile.photo_key);
  if (!object?.Body) {
    // The file is gone from the bucket (deleted by hand, say) while the profile still
    // names it: that is no photo. The key is cleared, only if it is still the same one
    // (never a photo saved a moment ago), so the person is asked for a new photo and
    // every screen falls back to their Google photo or initials (realtime carries it).
    // Only when R2 says the file does not exist: a failure to reach it clears nothing.
    if ((await objectExists(profile.photo_key)) === false) {
      await supabaseAdmin().from("profiles").update({ photo_key: null }).eq("id", id).eq("photo_key", profile.photo_key);
      return new NextResponse("No photo", { status: 404, headers: { "x-photo": "missing" } });
    }
    return new NextResponse("Photo unavailable", { status: 503 });
  }

  const bytes = await object.Body.transformToByteArray();
  return new NextResponse(bytes.buffer as ArrayBuffer, {
    headers: {
      "Content-Type": object.ContentType ?? "image/webp",
      // Private to signed-in viewers; a changed face arrives under a new ?v.
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}
