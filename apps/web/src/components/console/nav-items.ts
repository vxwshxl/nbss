import { roleAllowed } from "@nbss/shared/identity";
import {
  ArrowLeftRight,
  BookOpen,
  Building2,
  CalendarCheck,
  CalendarPlus,
  CalendarRange,
  ClipboardList,
  FileSpreadsheet,
  Footprints,
  Gauge,
  Inbox,
  KeyRound,
  LayoutDashboard,
  MapPinned,
  NotebookPen,
  Radar,
  ReceiptIndianRupee,
  Route,
  ScrollText,
  Siren,
  Smartphone,
  Download,
  Eye,
  Sparkles,
  Timer,
  BrushCleaning,
  UserRound,
  UserRoundCheck,
  UserRoundCog,
  UserRoundSearch,
  Users,
  type LucideIcon,
  ListChecks,
} from "lucide-react";

import type { NavIndexItem } from "@/components/shell/nav-index";
import type { Role } from "@/lib/auth";

/**
 * The console's navigation, as data.
 *
 * Deliberately NOT a `"use client"` module, and that is the whole reason this
 * file exists separately from `console-nav.tsx`.
 *
 * In the RSC model every export of a `"use client"` module becomes a *client
 * reference* — a stub the server can render or pass as a prop, but cannot call.
 * `navIndexFor` is a plain function over plain strings, and the console layout
 * is a Server Component that calls it to build the breadcrumb index. Leaving it
 * beside the component meant the layout was trying to invoke a stub, which
 * failed at runtime with "Attempted to call navIndexFor() from the server".
 *
 * So the data and the pure helpers live here, where both sides may import them,
 * and only the rendering lives behind the client boundary.
 */
type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Roles that may see the item. Omitted means everybody. */
  roles?: Role[];
  exact?: boolean;
  /** Leaves the console. Gets an arrow, and never matches as active. */
  away?: boolean;
};

type NavGroup = { label?: string; items: NavItem[] };

/**
 * The console's navigation, in one list.
 *
 * Every destination declares which roles may reach it, rather than each role
 * declaring its own menu. Four hand-written menus is how a route ends up in
 * three of them and missing from the fourth after a rename — and this product
 * has several audiences whose screens genuinely overlap: a field officer and an admin
 * share almost everything, a supervisor has the same screens for their own site only
 * (Postgres filters the rows, 0077), a guard and a client share almost nothing.
 *
 * A field officer passes every list that names "supervisor" (see `roleAllowed`);
 * the whole-area pages name "field_officer" and leave the supervisor out.
 *
 * This is presentation, not protection. A nav that omits a link does not stop
 * anyone typing the URL, so every page behind these links calls `requireRole`
 * for itself, next to the data it is protecting, where it cannot drift out of
 * step with a route rename.
 */
export const groups: NavGroup[] = [
  // The desk's front door, first and one per line: the day at a glance, the website's
  // enquiries (badged until someone answers them) and the clients' bookings.
  {
    label: "CRM",
    items: [
      {
        href: "/console",
        label: "Dashboard",
        icon: LayoutDashboard,
        roles: ["admin", "supervisor"],
        exact: true,
      },
      { href: "/console/submissions", label: "Enquiries", icon: Inbox, roles: ["admin", "field_officer"] },
      { href: "/console/bookings", label: "Bookings", icon: ClipboardList, roles: ["admin", "field_officer"] },
    ],
  },
  {
    items: [
      // The guard's and the client's landing screens. Each is that role's
      // entire reason for having a login, so each sits alone at the top rather
      // than inside a section of one.
      { href: "/console/duty", label: "Today's duty", icon: Timer, roles: ["guard"] },
      { href: "/console/site", label: "My site", icon: Building2, roles: ["client"] },
      { href: "/console/book", label: "Book guards", icon: CalendarPlus, roles: ["client"] },
    ],
  },
  // The four modules the desk works in, named as the agency names them. Each is
  // one job: where the guards are, who is on which shift, the people and phones
  // doing the guarding, and the hours that payroll and billing come from.
  {
    label: "Location tracking",
    items: [
      { href: "/console/live", label: "Live tracking", icon: Radar, roles: ["admin", "supervisor"] },
      { href: "/console/routes", label: "Route history", icon: Route, roles: ["admin", "supervisor"] },
      { href: "/console/sites", label: "Sites & geofences", icon: MapPinned, roles: ["admin", "supervisor"] },
      { href: "/console/site-visits", label: "Site Visits", icon: Footprints, roles: ["admin", "field_officer"] },
    ],
  },
  {
    label: "Shift management",
    items: [
      { href: "/console/roster", label: "Roster", icon: CalendarRange, roles: ["admin", "supervisor"] },
      { href: "/console/replacements", label: "Replacements", icon: ArrowLeftRight, roles: ["admin", "supervisor"] },
      { href: "/console/handover", label: "Handover notes", icon: NotebookPen, roles: ["admin", "supervisor"] },
    ],
  },
  {
    label: "Security management",
    items: [
      { href: "/console/guards", label: "Guards", icon: UserRound, roles: ["admin", "supervisor"] },
      { href: "/console/housekeepers", label: "Housekeepers", icon: BrushCleaning, roles: ["admin", "supervisor"] },
      { href: "/console/field-officers", label: "Field Officers", icon: UserRoundSearch, roles: ["admin"] },
      { href: "/console/supervisors", label: "Supervisors", icon: UserRoundCog, roles: ["admin", "field_officer"] },
      { href: "/console/guard-relievers", label: "Guard Relievers", icon: UserRoundCheck, roles: ["admin", "field_officer"] },
      { href: "/console/devices", label: "Devices", icon: Smartphone, roles: ["admin", "supervisor"] },
      { href: "/console/sos", label: "SOS alerts", icon: Siren, roles: ["admin", "supervisor"] },
    ],
  },
  {
    label: "Attendance",
    items: [
      {
        href: "/console/attendance",
        label: "Attendance",
        icon: CalendarCheck,
        roles: ["admin", "supervisor", "guard", "guard_reliever"],
      },
      { href: "/console/check-ins", label: "Check-in log", icon: ListChecks, roles: ["admin", "supervisor"] },
      { href: "/console/reports", label: "Reports", icon: FileSpreadsheet, roles: ["admin", "supervisor"] },
    ],
  },
  {
    label: "Billing",
    items: [
      { href: "/console/software-fee", label: "Software fee", icon: ReceiptIndianRupee, roles: ["admin"] },
      { href: "/console/maps-usage", label: "Maps usage", icon: Gauge, roles: ["admin"] },
      { href: "/console/impressions", label: "Impressions", icon: Eye, roles: ["admin"] },
    ],
  },
  {
    label: "Ask",
    items: [
      // Every role, because every role has a different question and the same
      // answer surface. A guard asks "how many hours did I work this week", a
      // client asks "is anyone on my gate", an admin asks "which sites are
      // empty" — and each of those is answered from tools that only that role
      // is offered. See `lib/ai/tools`.
      { href: "/console/assistant", label: "Assistant", icon: Sparkles },
    ],
  },
  {
    label: "Administration",
    items: [
      { href: "/console/users", label: "Users", icon: Users, roles: ["admin", "field_officer"] },
      { href: "/console/roles", label: "Roles", icon: KeyRound, roles: ["admin", "field_officer"] },
      { href: "/console/audit", label: "Audit log", icon: ScrollText, roles: ["admin"] },
      { href: "/console/app-updates", label: "App updates", icon: Download, roles: ["admin"] },
      { href: "/console/guide", label: "Guide", icon: BookOpen, roles: ["admin"] },
    ],
  },
  {
    label: "Account",
    items: [
      { href: "/console/profile", label: "My profile", icon: UserRound },
    ],
  },
];

/** Every destination in the console, flat, for the breadcrumbs and the palette. */
export const CONSOLE_NAV_INDEX: NavIndexItem[] = groups.flatMap((group) =>
  group.items
    .filter((item) => !item.away)
    .map((item) => ({
      href: item.href,
      label: item.label,
      group: group.label,
      exact: item.exact,
    })),
);

/** The subset of the index this role can actually reach. */
export function navIndexFor(role: Role): NavIndexItem[] {
  const allowed = new Set(
    groups
      .flatMap((g) => g.items)
      .filter((i) => !i.away && (!i.roles || roleAllowed(role, i.roles)))
      .map((i) => i.href),
  );
  return CONSOLE_NAV_INDEX.filter((i) => allowed.has(i.href));
}


/** Every page a role can open, by group, for the Roles page. */
export function pagesFor(role: Role): { group: string; pages: string[] }[] {
  return groups
    .map((g) => ({
      group: g.label ?? "Home",
      pages: g.items.filter((i) => !i.away && (!i.roles || roleAllowed(role, i.roles))).map((i) => i.label),
    }))
    .filter((g) => g.pages.length > 0);
}
