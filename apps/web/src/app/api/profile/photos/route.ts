import { NextResponse } from "next/server";

import { currentProfile } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Who has a profile photo, and where it is: `{ photos: { <id>: <key or URL> } }`.
 * A live photo is its bucket key (`profiles/…`); otherwise someone signed in with
 * Google gets that photo's https URL, so it shows everywhere a live one would.
 *
 * One small read when the console or the app opens, so an avatar anywhere needs
 * nothing but the person's id to find their face; lists do not each have to
 * fetch photo columns. After this, realtime changes to `profiles` keep the map
 * current (an event carries the new `photo_key`), so a fresh face shows up
 * without asking again.
 *
 * Read with the admin client because the answer is the same for every signed-in
 * viewer — the photos themselves are served to anyone signed in — and a
 * client's RLS cannot read worker profiles. It names ids, keys and the Google photo addresses the console already shows.
 *
 * GET /api/profile/photos   → { ok: true, photos }
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const viewer = await currentProfile();
  if (!viewer) return NextResponse.json({ ok: false, error: "Please sign in again." }, { status: 401 });

  const photos: Record<string, string> = {};
  const db = supabaseAdmin();
  // Paged: PostgREST returns at most a thousand rows a request.
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("profiles")
      .select("id, photo_key, avatar_url")
      // Deactivated people too: their photo still shows on their card and in old records.
      .or("photo_key.not.is.null,avatar_url.not.is.null")
      .order("id")
      .range(from, from + 999);
    if (error) return NextResponse.json({ ok: false, error: "Could not read photos." }, { status: 502 });
    for (const row of data ?? []) {
      const where = row.photo_key ?? (row.avatar_url?.startsWith("https://") ? row.avatar_url : null);
      if (where) photos[row.id] = where;
    }
    if (!data || data.length < 1000) break;
  }

  return NextResponse.json({ ok: true, photos }, { headers: { "Cache-Control": "private, no-store" } });
}
