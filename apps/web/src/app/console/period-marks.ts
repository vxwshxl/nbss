"use server";

import { requireRole } from "@/lib/auth";
import { periodBounds } from "@/lib/period";
import { supabaseServer } from "@/lib/supabase/server";

/** What the period picker colours: shifts checked in, narrowed as the page is. */
export type MarkSource = { kind: "attendance"; guard?: string | null; site?: string | null };

/** The picker's grid: a month of days ("2026-12"), a year of months ("2026"), or twelve years ending at one ("2026"). */
export type MarkScope = "days" | "months" | "years";

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * How many shifts started in each cell of the picker's grid, keyed "YYYY-MM-DD",
 * "YYYY-MM" or "YYYY". Cells with none are left out, so the picker leaves them plain.
 */
export async function periodMarks(source: MarkSource, scope: MarkScope, key: string): Promise<Record<string, number>> {
  await requireRole("admin", "supervisor");
  if (source.kind !== "attendance") return {};
  const ok = scope === "days" ? /^\d{4}-\d{2}$/.test(key) : /^\d{4}$/.test(key);
  if (!ok) return {};

  const supabase = await supabaseServer();
  const base = (from: Date, to: Date, head: boolean) => {
    let q = supabase
      .from("attendance")
      .select("check_in_at", head ? { count: "exact", head: true } : undefined)
      .not("check_in_at", "is", null)
      .gte("check_in_at", from.toISOString())
      .lt("check_in_at", to.toISOString());
    if (source.guard && UUID.test(source.guard)) q = q.eq("guard_id", source.guard);
    if (source.site && UUID.test(source.site)) q = q.eq("site_id", source.site);
    return q;
  };

  const out: Record<string, number> = {};

  if (scope === "days") {
    // A month is a few thousand punches at most: read their times a page at a time and bucket by IST day.
    const { from, to } = periodBounds("month", key);
    const PAGE = 1000;
    for (let offset = 0; offset < 20_000; offset += PAGE) {
      const { data, error } = await base(from, to, false).order("check_in_at").range(offset, offset + PAGE - 1);
      if (error || !data) break;
      for (const r of data as { check_in_at: string | null }[]) {
        if (!r.check_in_at) continue;
        const day = new Date(r.check_in_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
        out[day] = (out[day] ?? 0) + 1;
      }
      if (data.length < PAGE) break;
    }
    return out;
  }

  // Months of a year, or twelve years: one count per cell, no rows sent back.
  const cells =
    scope === "months"
      ? Array.from({ length: 12 }, (_, i) => `${key}-${String(i + 1).padStart(2, "0")}`)
      : Array.from({ length: 12 }, (_, i) => String(Number(key) - 11 + i));
  const counts = await Promise.all(
    cells.map(async (c) => {
      const { from, to } = periodBounds(scope === "months" ? "month" : "year", c);
      const { count } = await base(from, to, true);
      return [c, count ?? 0] as const;
    }),
  );
  for (const [c, n] of counts) if (n > 0) out[c] = n;
  return out;
}
