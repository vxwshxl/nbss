/**
 * Who someone is, decided identically on every client.
 *
 * A worker signs in with their name and their 10-digit mobile number (staff add
 * a code emailed to them); a client signs in with Google. Supabase Auth is built
 * around an email address, so a worker without one gets an address synthesized
 * from their employee code and kept entirely internal — never displayed, never
 * sent to, never typed by anyone. The subdomain deliberately accepts no mail, so a
 * misconfiguration cannot quietly deliver a password reset somewhere.
 *
 * These rules were previously only in the web app's `lib/auth.ts`. The phone
 * has to normalise a code the same way before it asks the server about it, and
 * a second copy would drift — so the pure half lives here and the server-only
 * half (session reading, account creation) stays where it can reach Postgres.
 */

export type Role = "developer" | "admin" | "field_officer" | "supervisor" | "guard_reliever" | "guard" | "client";

/** Highest authority first. Mirrors the `user_role` enum's order in Postgres. */
export const ROLES: readonly Role[] = ["developer", "admin", "field_officer", "supervisor", "guard_reliever", "guard", "client"];

export const ROLE_LABEL: Record<Role, string> = {
  developer: "Developer",
  admin: "Administrator",
  field_officer: "Field Officer",
  supervisor: "Supervisor",
  guard_reliever: "Guard Reliever",
  guard: "Guard",
  client: "Client",
};

/**
 * What a guard-role account does on site (0050_housekeeping.sql). A housekeeper works
 * a site exactly as a guard does, so in the database they are the guard role with a
 * trade; everywhere a person reads, the trade is shown as its own role.
 */
export type Trade = "security" | "housekeeping";

/** The roles a person picks from: the six, with Housekeeper beside Guard. */
export type RoleChoice = Role | "housekeeping";

export const ROLE_CHOICES: readonly RoleChoice[] = ["developer", "admin", "field_officer", "supervisor", "guard_reliever", "guard", "housekeeping", "client"];

export const ROLE_CHOICE_LABEL: Record<RoleChoice, string> = { ...ROLE_LABEL, housekeeping: "Housekeeper" };

/** The choice a profile is shown as. */
export function roleChoice(role: Role, trade?: string | null): RoleChoice {
  return role === "guard" && trade === "housekeeping" ? "housekeeping" : role;
}

/** What a choice is stored as. */
export function fromRoleChoice(choice: RoleChoice): { role: Role; trade: Trade } {
  return choice === "housekeeping" ? { role: "guard", trade: "housekeeping" } : { role: choice, trade: "security" };
}

/** "Guard", "Housekeeper", "Supervisor" … for a profile. */
export function roleLabel(role: Role, trade?: string | null): string {
  return ROLE_CHOICE_LABEL[roleChoice(role, trade)];
}

/** Staff and guards. Everyone who works for NBSS rather than buys from it. */
export function isWorker(role: Role): boolean {
  return role !== "client";
}

/**
 * The office side: the console and the staff screens of the app. A supervisor is on
 * it, but only for their own site; see `seesAllSites`.
 */
export function isStaff(role: Role): boolean {
  return seesAllSites(role) || role === "supervisor";
}

/**
 * Every site, not just one's own: what `is_staff()` means in Postgres (0077). A
 * field officer runs the whole area; a supervisor sees the sites they are posted to.
 */
export function seesAllSites(role: Role): boolean {
  return role === "developer" || role === "admin" || role === "field_officer";
}

/**
 * Checks in from anywhere, with no site, and is tracked until checking out (0082, 0088):
 * the field officer and the guard reliever. A guard checks in at their site; a
 * supervisor at a site they supervise.
 */
export function checksInAnywhere(role: Role): boolean {
  return role === "field_officer" || role === "guard_reliever";
}

/**
 * Checks in and out from the app's staff screens rather than the guard's Duty screen:
 * supervisors, field officers and guard relievers.
 */
export function checksInAsStaff(role: Role): boolean {
  return role === "supervisor" || checksInAnywhere(role);
}

/**
 * Uses the app's staff screens (the live map): the office side, and the guard
 * reliever, who is not on the console but sees every site on the map, and the people
 * at a site while standing inside it (0088).
 */
export function usesStaffApp(role: Role): boolean {
  return isStaff(role) || role === "guard_reliever";
}

/** Administrators and developers. A developer can do everything an admin can. */
export function isAdmin(role: Role): boolean {
  return role === "developer" || role === "admin";
}

/**
 * Whether `role` passes a check written as a list of roles. A developer passes
 * any list an administrator would, so call sites keep naming "admin" and the
 * developer comes along without every list repeating it.
 *
 * Likewise a field officer passes any list a supervisor would: they do all a
 * supervisor does, at every site (what the data shows is decided by Postgres).
 * Pages for the whole area only, such as enquiries or users, name "field_officer"
 * and leave "supervisor" out.
 */
export function roleAllowed(role: Role, allowed: readonly Role[]): boolean {
  return (
    allowed.includes(role) ||
    (role === "developer" && allowed.includes("admin")) ||
    (role === "field_officer" && allowed.includes("supervisor"))
  );
}

const STAFF_DOMAIN = "staff.nbss.co.in";

/** Clients register with a real address; only workers get a synthetic one. */
const CLIENT_DOMAIN_NOTE =
  "Clients sign in with their own email, so this is never called for them.";

export function codeToEmail(code: string): string {
  return `${normaliseCode(code).toLowerCase()}@${STAFF_DOMAIN}`;
}

export { CLIENT_DOMAIN_NOTE };

/** Codes are stored and compared uppercase, so case at the keypad never matters. */
/** Upper-cased, no spaces; a bare number ("11") is read as NBSS-11. */
export function normaliseCode(code: string): string {
  return expandEmployeeCode(code);
}

/** Mirrors the CHECK constraint on profiles.employee_code. */
export function isValidCode(code: string): boolean {
  return /^[A-Z0-9-]{3,20}$/.test(normaliseCode(code));
}

/**
 * A name as sign-in compares it: case does not matter, a space typed before or after
 * it is dropped, and a run of spaces counts as one. A space between words still
 * matters — "Veeshal Bodosa" is not "VeeshalBodosa".
 */
export function normaliseName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** The sign-in mobile: exactly 10 digits, an Indian mobile starting 6–9. */
export function isValidMobile(mobile: string): boolean {
  return /^[6-9]\d{9}$/.test(mobile);
}

/**
 * Good enough to be worth sending to the server.
 *
 * Not a claim that the address exists — only the server can know that, and it
 * finds out by mailing it. This is the check that stops an obvious typo
 * becoming a round trip.
 */
export function isValidEmail(email: string): boolean {
  const trimmed = email.trim();
  return trimmed.length >= 5 && trimmed.length <= 254 && /^[^\s@]+@[^\s@.]+\.[^\s@]+$/.test(trimmed);
}

/** Indian mobile numbers, with or without the +91 the keypad may or may not add. */
export function normalisePhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

/**
 * Country codes the phone fields offer. India first and preset; then the neighbours
 * and the countries families most often work in.
 */
export const COUNTRY_CODES = [
  { code: "+91", label: "India" },
  { code: "+977", label: "Nepal" },
  { code: "+975", label: "Bhutan" },
  { code: "+880", label: "Bangladesh" },
  { code: "+95", label: "Myanmar" },
  { code: "+971", label: "UAE" },
  { code: "+966", label: "Saudi Arabia" },
  { code: "+65", label: "Singapore" },
  { code: "+44", label: "UK" },
  { code: "+1", label: "USA / Canada" },
] as const;

/**
 * How a number is stored: an Indian number as its 10 digits (as every number on file
 * already is), any other as "+<code><10 digits>".
 */
export function joinPhone(countryCode: string, national: string): string {
  const digits = national.replace(/\D/g, "");
  return countryCode === "+91" ? digits : `${countryCode}${digits}`;
}

/** The other way: the country code and the 10 digits, for a phone field's starting value. */
export function splitPhone(stored: string | null | undefined): { code: string; national: string } {
  const t = (stored ?? "").replace(/[\s-]/g, "");
  if (t.startsWith("+") && !t.startsWith("+91")) {
    const c = COUNTRY_CODES.map((x) => x.code).sort((a, b) => b.length - a.length).find((x) => t.startsWith(x));
    if (c) return { code: c, national: t.slice(c.length).replace(/\D/g, "") };
  }
  return { code: "+91", national: normalisePhone(t) };
}

/** Exactly 10 digits after the country code; an Indian mobile starts 6–9. */
export function isValidPhone(phone: string): boolean {
  const { code, national } = splitPhone(phone);
  if (!/^\d{10}$/.test(national)) return false;
  return code === "+91" ? /^[6-9]/.test(national) : true;
}

/**
 * The one or two letters an avatar falls back to when there is no photo.
 * "Diyan Brahma" → "DB", "Ripun" → "RI", "" → "?".
 *
 * Lived as a private copy in four components on the web before it was centralised; the
 * Expo app would have made a fifth, so it moved here instead. Keep new avatars on this one
 * so a name renders the same in the browser and on a phone.
 */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (!first || !last) return "?";
  if (parts.length === 1) return first.slice(0, 2).toUpperCase();
  return `${first[0] ?? ""}${last[0] ?? ""}`.toUpperCase() || "?";
}

export const EMPLOYEE_PREFIX = "NBSS-";

/**
 * "42", "042", "NBSS-42" and "nbss-042" all mean NBSS-42: codes run 1, 2, 3… with no
 * leading zeros, and a zero typed from an old printed card is dropped. Any other code
 * is kept as written.
 */
export function expandEmployeeCode(raw: string): string {
  const code = raw.trim().toUpperCase().replace(/\s+/g, "");
  const n = /^(?:NBSS-)?(\d{1,6})$/.exec(code)?.[1];
  return n ? `${EMPLOYEE_PREFIX}${Number(n)}` : code;
}
