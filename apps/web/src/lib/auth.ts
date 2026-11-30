import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";

import { isAdmin, roleAllowed, type Trade } from "@nbss/shared/identity";
import { expandEmployeeCode } from "@nbss/shared/identity";

import { impersonatedId, type Session } from "@/lib/impersonation";
import { bearerToken, supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import type { Enums, Row } from "@/lib/supabase/types";

export type Role = Enums["user_role"];

export { isAdmin, roleAllowed };
export type Profile = Row<"profiles">;

/**
 * Identity for people who do not have email.
 *
 * A guard signs in with their name and mobile number. Supabase Auth is built
 * around an email address, so one is synthesized from their employee code and
 * kept entirely internal — it is never displayed, never sent to,
 * and never typed by anyone. The subdomain is deliberately one that does not
 * accept mail, so a misconfiguration cannot quietly deliver a password reset
 * somewhere unintended.
 *
 * Staff with a real address keep it: their sign-in code is mailed there.
 */
const STAFF_DOMAIN = "staff.nbss.co.in";

export function codeToEmail(code: string): string {
  return `${normaliseCode(code).toLowerCase()}@${STAFF_DOMAIN}`;
}

/** Codes are stored and compared uppercase, so case at the keypad never matters. */
export function normaliseCode(code: string): string {
  return expandEmployeeCode(code);
}

/** Mirrors the CHECK constraint on profiles.employee_code. */
export function isValidCode(code: string): boolean {
  return /^[A-Z0-9-]{3,20}$/.test(normaliseCode(code));
}

/**
 * The signed-in person's profile, or null.
 *
 * `getClaims()` verifies the session JWT locally against the project's ES256
 * signing key (fetched once and cached), so this costs no round trip to the
 * Auth server — `getUser()` did, and the layout, the page and the middleware
 * each paid it on every navigation. A token is still refused once it expires
 * (an hour at most), and the profile row below is read on every request, so
 * deactivating someone takes effect on their next click.
 *
 * Wrapped in React's `cache()` so the layout and the page share one lookup per
 * request instead of repeating it.
 */
export const currentProfile = cache(async (): Promise<Profile | null> => {
  const [supabase, token] = await Promise.all([supabaseServer(), bearerToken()]);

  const { data: claims } = await supabase.auth.getClaims(token ?? undefined);
  const userId = claims?.claims?.sub;
  if (!userId) return null;

  const { data } = await supabase.from("profiles").select("*").eq("id", userId).single();

  // A profile row that is missing or deactivated means no access, even though
  // the auth user still exists — deactivating a guard should not require
  // deleting their attendance history.
  if (!data || !data.active) return null;

  return data;
});

/**
 * The real account, plus whoever the console is currently being viewed as.
 *
 * The impersonation cookie is only honoured when the *real* account is a
 * developer, checked here on every request rather than trusted from the cookie —
 * so forging it gains nothing.
 */
export const currentSession = cache(async (): Promise<Session | null> => {
  const realProfile = await currentProfile();
  if (!realProfile) return null;

  const viewAs = await impersonatedId();

  if (!viewAs || realProfile.role !== "developer" || viewAs === realProfile.id) {
    return { profile: realProfile, realProfile, impersonating: false };
  }

  const { data } = await supabaseAdmin().from("profiles").select("*").eq("id", viewAs).maybeSingle();

  // A stale cookie pointing at a deleted or deactivated account simply falls
  // back to the admin's own view rather than locking them out.
  if (!data || !data.active) return { profile: realProfile, realProfile, impersonating: false };

  return { profile: data, realProfile, impersonating: true };
});

/**
 * Signed in, but on an account an administrator has switched off. Such a person is
 * sent to /account-inactive, which says so, rather than back to a sign-in form that
 * would only refuse them again.
 */
async function signedInButInactive(): Promise<boolean> {
  const [supabase, token] = await Promise.all([supabaseServer(), bearerToken()]);
  const { data: claims } = await supabase.auth.getClaims(token ?? undefined);
  const userId = claims?.claims?.sub;
  if (!userId) return false;
  const { data } = await supabaseAdmin().from("profiles").select("active").eq("id", userId).maybeSingle();
  return !!data && !data.active;
}

/** Redirects to sign-in when nobody is signed in. */
export async function requireProfile(): Promise<Profile> {
  const session = await currentSession();
  if (!session) redirect((await signedInButInactive()) ? "/account-inactive" : "/login");
  return session.profile;
}

/** Like requireProfile, but keeps hold of who is really signed in. */
export async function requireSession(): Promise<Session> {
  const session = await currentSession();
  if (!session) redirect((await signedInButInactive()) ? "/account-inactive" : "/login");
  return session;
}

/**
 * Redirects when the signed-in person's role is not on the list.
 *
 * Sending someone to their own dashboard rather than to an error page: a guard
 * who follows a stale link to an admin screen has not done anything wrong, and
 * a permission error would just be noise.
 */
export async function requireRole(...roles: Role[]): Promise<Profile> {
  const profile = await requireProfile();
  if (!roleAllowed(profile.role, roles)) redirect(homeFor(profile.role));
  return profile;
}

/** Role check that also reports whether this is an impersonated view. */
export async function requireRoleSession(...roles: Role[]): Promise<Session> {
  const session = await requireSession();
  if (!roleAllowed(session.profile.role, roles)) redirect(homeFor(session.profile.role));
  return session;
}

/** Where each role lands after signing in. */
export function homeFor(role: Role): string {
  switch (role) {
    case "developer":
    case "admin":
    case "field_officer":
    case "supervisor":
      return "/console";
    case "guard":
      return "/console/duty";
    case "guard_reliever":
      // Works from the app; on the website, their own attendance.
      return "/console/attendance";
    case "client":
      return "/console/site";
  }
}

/**
 * Creates a login and its profile together.
 *
 * Both halves must exist or neither should: an auth user without a profile can
 * sign in and then hit a wall, and a profile without an auth user is a row
 * nobody can ever use. If the profile insert fails the auth user is deleted
 * again, which is the closest thing to a transaction available across the two.
 */
export async function createStaffAccount(input: {
  fullName: string;
  role: Role;
  /** A guard-role account's trade (0050); security unless said. */
  trade?: Trade;
  /** The SOS button; on unless said (0052). */
  sosEnabled?: boolean;
  phone: string;
  email?: string;
}): Promise<{ id: string; employeeCode: string } | { error: string }> {
  const admin = supabaseAdmin();
  const fullName = input.fullName.trim().replace(/\s+/g, " ");
  const phone = input.phone.trim();

  // One mobile, one active account (0075). Names may repeat.
  const holder = await mobileHolder(phone);
  if (holder) return { error: mobileTakenMessage(holder) };

  const email = input.email?.trim().toLowerCase() || null;
  if (email) {
    const { data: emailTaken } = await admin
      .from("profiles")
      .select("id")
      .eq("email", email)
      .maybeSingle();
    if (emailTaken) return { error: `${email} already belongs to another account.` };
  }

  /**
   * The code is never typed: the next free NBSS- number is taken. Two people added
   * at the same moment would be handed the same one, and the second insert would hit
   * the unique code — so on a clash the next number is tried, rather than failing.
   */
  for (let attempt = 0; attempt < 10; attempt++) {
    const { data: next } = await admin.rpc("next_employee_code");
    const base = Number(String(next ?? "NBSS-1").replace(/^NBSS-/, "")) || 1;
    const code = `NBSS-${base + attempt}`;

    const { data: taken } = await admin.from("profiles").select("id").eq("employee_code", code).maybeSingle();
    if (taken) continue;

    const { data: created, error: authError } = await admin.auth.admin.createUser({
      email: email ?? codeToEmail(code),
      // Marked confirmed on creation, so Supabase never tries to deliver a
      // verification mail to an address that does not receive any. No password:
      // nobody signs in with one.
      email_confirm: true,
      user_metadata: { employee_code: code, full_name: fullName },
    });
    if (authError || !created.user) {
      // The synthesized address of a code someone else took a moment ago.
      if (!email && /already|registered|exists/i.test(authError?.message ?? "")) continue;
      return { error: authError?.message ?? "Could not create the login." };
    }

    const { error: profileError } = await admin.from("profiles").insert({
      id: created.user.id,
      employee_code: code,
      role: input.role,
      trade: input.role === "guard" ? (input.trade ?? "security") : "security",
      sos_enabled: input.sosEnabled ?? true,
      full_name: fullName,
      phone: phone || null,
      email,
    });

    if (profileError) {
      await admin.auth.admin.deleteUser(created.user.id);
      if (profileError.code === "23505" && /employee_code/.test(profileError.message)) continue;
      return { error: profileError.message };
    }

    return { id: created.user.id, employeeCode: code };
  }
  return { error: "Could not find a free employee code. Try again." };
}

/**
 * The active account that already holds a mobile number, compared on its last ten
 * digits as the database compares it (0075), or null when it is free. `exceptId` is
 * the account being edited, which may keep its own number.
 */
export async function mobileHolder(
  phone: string | null | undefined,
  exceptId?: string,
): Promise<{ id: string; full_name: string; employee_code: string } | null> {
  const key = String(phone ?? "").replace(/\D/g, "").slice(-10);
  if (!key) return null;
  let query = supabaseAdmin()
    .from("profiles")
    .select("id, full_name, employee_code, phone")
    .eq("active", true)
    .like("phone", `%${key.slice(-4)}`);
  if (exceptId) query = query.neq("id", exceptId);
  const { data } = await query;
  return (data ?? []).find((p) => String(p.phone ?? "").replace(/\D/g, "").slice(-10) === key) ?? null;
}

export function mobileTakenMessage(holder: { full_name: string; employee_code: string }): string {
  return `This mobile number already belongs to ${holder.full_name} (${holder.employee_code}). Each person needs their own number.`;
}

/**
 * Resolves an employee code to the address its login is registered under.
 *
 * Runs on the admin client because it necessarily happens before anyone is
 * signed in, and so has nothing to be filtered by. It returns null for both an
 * unknown code and a deactivated one — the sign-in action reports a single
 * message for either, so a stranger cannot use the form to learn which
 * employee codes exist.
 */
export async function emailForCode(code: string): Promise<string | null> {
  const normalised = normaliseCode(code);
  if (!isValidCode(normalised)) return null;

  const admin = supabaseAdmin();

  const { data: profile } = await admin
    .from("profiles")
    .select("id, active")
    .eq("employee_code", normalised)
    .maybeSingle();

  if (!profile || !profile.active) return null;

  const { data } = await admin.auth.admin.getUserById(profile.id);
  return data.user?.email ?? null;
}

/** Appends to the audit log. Never throws: a failed log must not fail the action. */
export async function audit(entry: {
  actor: Profile | null;
  action: string;
  entity?: string;
  entityId?: string;
  detail?: Record<string, unknown>;
  ip?: string | null;
}): Promise<void> {
  try {
    await supabaseAdmin()
      .from("audit_log")
      .insert({
        actor_id: entry.actor?.id ?? null,
        actor_code: entry.actor?.employee_code ?? null,
        action: entry.action,
        entity: entry.entity ?? null,
        entity_id: entry.entityId ?? null,
        detail: (entry.detail ?? null) as never,
        ip: entry.ip ?? null,
      });
  } catch {
    // Swallowed deliberately — losing an audit line is bad, but refusing a
    // guard's check-in because the log was unreachable is worse.
  }
}
