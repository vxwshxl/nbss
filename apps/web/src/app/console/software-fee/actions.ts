"use server";

import { revalidatePath } from "next/cache";
import sharp from "sharp";

import { currentSession } from "@/lib/auth";
import { markFeePaid } from "@/lib/billing/fee";
import { checkoutSignatureValid, createOrder, razorpayConfigured, razorpayKeyId } from "@/lib/billing/razorpay";
import type { FeeInvoice, FeeSettings } from "@/components/console/fee-workspace";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

type Start =
  | { ok: true; orderId: string; keyId: string; amountPaise: number; number: string; prefill: { name: string; email: string; contact: string } }
  | { ok: false; error: string };

async function payer() {
  const session = await currentSession();
  const role = session?.realProfile.role;
  return session && (role === "admin" || role === "developer") ? session : null;
}

/** Opens a Razorpay order for one unpaid month. Admins and developers. */
export async function startFeePayment(invoiceId: string): Promise<Start> {
  const session = await payer();
  if (!session) return { ok: false, error: "Only an administrator can pay the software fee." };
  const db = supabaseAdmin(session.realProfile.id);
  const { data: inv } = await db.from("software_fee_invoices").select("id, number, period, total_paise, status, is_test").eq("id", invoiceId).maybeSingle();
  if (!inv) return { ok: false, error: "That invoice was not found." };
  if (!razorpayConfigured()) {
    return { ok: false, error: "Online payment is not set up on the server yet." };
  }
  if (inv.status === "paid") return { ok: false, error: "This month is already paid." };
  if (inv.total_paise < 100) return { ok: false, error: "Nothing to pay for this month." };
  // Months are paid in order: an earlier unpaid month comes first.
  const { count: earlier } = await db
    .from("software_fee_invoices")
    .select("id", { count: "exact", head: true })
    .eq("is_test", !!inv.is_test)
    .eq("status", "unpaid")
    .gte("total_paise", 100)
    .lt("period", inv.period);
  if (earlier) return { ok: false, error: "Pay the earlier unpaid month first." };
  const order = await createOrder({
    amountPaise: inv.total_paise,
    receipt: inv.number,
    notes: { kind: "nbss_software_fee", invoice_id: inv.id, period: inv.period, side: inv.is_test ? "test" : "live" },
  });
  if ("error" in order) return { ok: false, error: order.error };
  await db.from("software_fee_invoices").update({ razorpay_order_id: order.id }).eq("id", inv.id);
  const p = session.realProfile;
  return {
    ok: true,
    orderId: order.id,
    keyId: razorpayKeyId(),
    amountPaise: inv.total_paise,
    number: inv.number,
    prefill: { name: p.full_name, email: p.email ?? "", contact: p.phone ?? "" },
  };
}

/** The checkout came back: check Razorpay's signature, then record the payment. */
export async function verifyFeePayment(input: { invoiceId: string; orderId: string; paymentId: string; signature: string }): Promise<{ ok: boolean; error?: string }> {
  const session = await payer();
  if (!session) return { ok: false, error: "Not allowed." };
  const { data: inv } = await supabaseAdmin().from("software_fee_invoices").select("is_test").eq("id", input.invoiceId).maybeSingle();
  if (!inv || !checkoutSignatureValid(input.orderId, input.paymentId, input.signature)) return { ok: false, error: "The payment could not be verified." };
  const r = await markFeePaid({ invoiceId: input.invoiceId, orderId: input.orderId, paymentId: input.paymentId, by: session.realProfile.id });
  revalidatePath("/console/software-fee");
  return r.ok ? { ok: true } : { ok: false, error: "Paid, but it could not be recorded yet. It will be picked up shortly." };
}

/** The rate per account and GST. Developers only; applies to the open month if unpaid and every month after. */
export async function saveFeeSettings(input: { perAccountRupees: number; gstPercent: number }): Promise<{ ok: boolean; error?: string }> {
  const session = await currentSession();
  if (session?.realProfile.role !== "developer" || session.impersonating) return { ok: false, error: "Only a developer can change the fee." };
  const paise = Math.round(Number(input.perAccountRupees) * 100);
  const gst = Number(input.gstPercent);
  if (!Number.isFinite(paise) || paise < 0 || paise > 1_000_000) return { ok: false, error: "Enter a rate between ₹0 and ₹10,000." };
  if (!Number.isFinite(gst) || gst < 0 || gst > 50) return { ok: false, error: "GST must be between 0 and 50%." };
  const { error } = await supabaseAdmin(session.realProfile.id)
    .from("software_fee_settings")
    .update({ per_guard_paise: paise, gst_percent: gst, updated_at: new Date().toISOString(), updated_by: session.realProfile.id })
    .eq("id", true);
  revalidatePath("/console/software-fee");
  return error ? { ok: false, error: error.message } : { ok: true };
}

/**
 * Who signs the invoice: name, designation and the signature image. Developers only.
 * `image`: a data URL just picked (PNG, JPEG or WebP), null to go back to the built-in
 * signature, undefined to keep the one there is. The server trims it, fits it to 200 px
 * high and stores a PNG, so whatever is uploaded prints the same size on the invoice.
 */
export async function saveFeeSignatory(input: { name: string; title: string; image?: string | null }): Promise<{ ok: boolean; error?: string }> {
  const session = await currentSession();
  if (session?.realProfile.role !== "developer" || session.impersonating) return { ok: false, error: "Only a developer can change who signs." };
  const name = String(input.name ?? "").trim().replace(/\s+/g, " ");
  const title = String(input.title ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80) return { ok: false, error: "Enter the signatory's name." };
  if (title.length < 2 || title.length > 80) return { ok: false, error: "Enter the designation." };

  const patch: { signatory_name: string; signatory_title: string; signature_image?: string | null; updated_at: string; updated_by: string } = {
    signatory_name: name,
    signatory_title: title,
    updated_at: new Date().toISOString(),
    updated_by: session.realProfile.id,
  };
  if (input.image === null) patch.signature_image = null;
  else if (typeof input.image === "string") {
    const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(input.image);
    if (!m) return { ok: false, error: "The signature must be a PNG, JPEG or WebP image." };
    const raw = Buffer.from(m[2]!, "base64");
    if (raw.length > 5 * 1024 * 1024) return { ok: false, error: "The signature must be under 5 MB." };
    try {
      const png = await sharp(raw).trim({ threshold: 20 }).resize({ height: 200, withoutEnlargement: true }).png({ compressionLevel: 9, palette: true }).toBuffer();
      patch.signature_image = `data:image/png;base64,${png.toString("base64")}`;
    } catch {
      return { ok: false, error: "That image could not be read." };
    }
    if (patch.signature_image.length > 400_000) return { ok: false, error: "That signature is too detailed; try a smaller image." };
  }
  const { error } = await supabaseAdmin(session.realProfile.id).from("software_fee_settings").update(patch).eq("id", true);
  revalidatePath("/console/software-fee");
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** Skip a month (a free or trial month), or bring a skipped one back. Developers only. */
export async function setFeeSkipped(invoiceId: string, skip: boolean, note?: string): Promise<{ ok: boolean; error?: string }> {
  const session = await currentSession();
  if (session?.realProfile.role !== "developer" || session.impersonating) return { ok: false, error: "Only a developer can skip a month." };
  const { error } = await supabaseAdmin(session.realProfile.id)
    .from("software_fee_invoices")
    .update({ status: skip ? "skipped" : "unpaid", skip_note: skip ? (note?.trim() || "Free month") : null, updated_at: new Date().toISOString() })
    .eq("id", invoiceId)
    .neq("status", "paid");
  revalidatePath("/console/software-fee");
  return error ? { ok: false, error: error.message } : { ok: true };
}

/**
 * The month to put in front of an admin now (FeeReminder): the oldest unpaid one with
 * something due, read as the fee page reads it (the live month brought up to date first).
 * Nothing for anyone but an admin or a developer, or when nothing is due.
 */
export async function feeReminder(): Promise<{ invoice: FeeInvoice; settings: FeeSettings; online: boolean } | null> {
  const session = await currentSession();
  const role = session?.profile.role;
  if (!session || (role !== "admin" && role !== "developer")) return null;
  const supabase = await supabaseServer();
  await supabase.rpc("software_fee_sync");
  const [{ data: settings }, { data: unpaid }] = await Promise.all([
    supabase.from("software_fee_settings").select("*").eq("id", true).maybeSingle(),
    supabase.from("software_fee_invoices").select("*").eq("status", "unpaid").gte("total_paise", 100).order("period", { ascending: true }).limit(1),
  ]);
  const invoice = unpaid?.[0];
  if (!settings || !invoice) return null;
  return { invoice: invoice as unknown as FeeInvoice, settings: settings as unknown as FeeSettings, online: razorpayConfigured() };
}
