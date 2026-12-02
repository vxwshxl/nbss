import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Earnings feed (contract v1, shared by every project that reports to
 * veeshal.me/api/earnings). GET with `Authorization: Bearer <EARNINGS_TOKEN>`.
 *
 * What BODOOKHRANG earns from NBSS is the software fee: `earned` is each month's
 * paid invoice before GST (GST goes to the government), `gross` is what was
 * billed that month, paid or not. `run_rate` is the current month's per-account
 * bill without one-time lines, so the board can show "₹ / month". Test invoices
 * never count.
 */
export const dynamic = "force-dynamic";

function authorized(req: NextRequest) {
  const want = process.env.EARNINGS_TOKEN;
  const got = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!want || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

type Line = { tag?: string | null; amount_paise?: number | null };

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data, error } = await supabaseAdmin()
    .from("software_fee_invoices")
    .select("period, status, amount_paise, lines")
    .eq("is_test", false)
    .order("period");
  if (error) return NextResponse.json({ error: "Unavailable" }, { status: 503 });

  const rows = (data ?? []) as { period: string; status: string; amount_paise: number; lines: Line[] | null }[];
  const months = rows
    .filter((r) => r.status !== "skipped")
    .map((r) => ({
      month: r.period.slice(0, 7),
      earned: r.status === "paid" ? r.amount_paise / 100 : 0,
      gross: r.amount_paise / 100,
    }));
  const latest = rows.filter((r) => r.status !== "skipped").at(-1);
  const recurring = latest
    ? (latest.lines?.length
        ? latest.lines.filter((l) => (l.tag ?? "").toLowerCase() !== "one-time").reduce((s, l) => s + Number(l.amount_paise ?? 0), 0)
        : latest.amount_paise) / 100
    : 0;

  return NextResponse.json(
    {
      version: 1,
      project: "nbss",
      currency: "INR",
      kind: "recurring",
      months,
      run_rate: recurring,
      labels: { earned: "Software fee paid", gross: "Billed" },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
