"use client";

import { useState, useTransition } from "react";
import { AlertTriangle, Battery, BatteryCharging, Check, Clock, MapPin, MapPinOff, ShieldCheck, Smartphone, Trash2, Users, X } from "lucide-react";
import { toast } from "sonner";

import { removeDevice, reviewFlaggedPunch, setDeviceStatus } from "@/app/console/devices/actions";
import {
  HeroPill,
  PreviewActions,
  PreviewBody,
  PreviewDialog,
  PreviewHero,
  Section,
  Stat,
  StatGrid,
  istDateTime,
} from "@/components/console/preview-kit";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable, type Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { cn } from "@/lib/utils";
import { DpImg } from "@/components/dp";
import { PersonPreviewDialog } from "@/components/console/person-preview";
import { ROLE_CHOICE_LABEL, type RoleChoice } from "@nbss/shared/identity";
import { appLabel } from "@/lib/tracking";

export type DeviceRow = {
  id: string;
  guardName: string;
  guardCode: string;
  /** The phone's owner (this row's account). */
  profileId: string;
  /** Guard, housekeeper, supervisor, field officer, office or client. */
  role: RoleChoice;
  phone: string;
  system: string;
  appVersion: string | null;
  status: "approved" | "pending" | "blocked";
  battery: number | null;
  charging: boolean | null;
  permission: string | null;
  gps: boolean | null;
  /** Android battery optimisation on: the OS may stop tracking when the app is closed. */
  batteryOptimized: boolean | null;
  lastSeenAt: string;
  firstSeenAt: string;
  /** Other guards who have signed in on this same phone. */
  sharedWith: string[];
  /** Everyone registered on this phone (same device id), this row's guard first. */
  people: { id: string; name: string; code: string; status: string; firstSeenAt: string; lastSeenAt: string; self: boolean }[];
  /** Who checked in from this phone in the last 30 days. */
  checkIns: { id: string; name: string; code: string; count: number; lastAt: string }[];
};

export type FlaggedPunch = {
  id: string;
  guardName: string;
  siteName: string;
  checkInAt: string;
  flag: string;
  phone: string | null;
  /** Who else uses this phone (by its unique device id), for "another guard's phone". */
  owners: string[];
};

/** The role tabs, in the Users page's order. */
const DEVICE_TABS: { value: RoleChoice | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "guard", label: "Guards" },
  { value: "housekeeping", label: "Housekeepers" },
  { value: "supervisor", label: "Supervisors" },
  { value: "field_officer", label: "Field Officers" },
  { value: "guard_reliever", label: "Guard Relievers" },
  { value: "admin", label: "Admins" },
  { value: "developer", label: "Developers" },
  { value: "client", label: "Clients" },
];

const FLAG_TEXT: Record<string, string> = {
  shared_device: "Another guard's phone",
  new_device: "Phone not yet approved",
  unknown_device: "No phone id",
};

/**
 * Guards' phones. A guard's first phone is approved by itself; anything after
 * that — a second phone, or a phone someone else already uses — waits here, and
 * check-ins from it are held below until a supervisor looks.
 */
export function DevicesWorkspace({ devices, flagged }: { devices: DeviceRow[]; flagged: FlaggedPunch[] }) {
  const [pending, start] = useTransition();
  const [openId, setOpenId] = useState<string | null>(null);
  const [tab, setTab] = useState<RoleChoice | "all">("all");
  // A person's profile, opened from the phone popup (over it).
  const [personId, setPersonId] = useState<string | null>(null);
  const open = devices.find((d) => d.id === openId) ?? null;
  const shown = tab === "all" ? devices : devices.filter((d) => d.role === tab);
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) =>
    start(async () => {
      const r = await fn();
      if (r.ok) toast.success(done);
      else toast.error(r.error ?? "That did not work.");
    });

  const columns: Column<DeviceRow>[] = [
    {
      header: "Person",
      cell: (r) => (
        <span className="block">
          <span className="block font-medium">{r.guardName}</span>
          <span className="block text-xs text-muted-foreground">
            <span className="font-mono">{r.guardCode}</span> · {ROLE_CHOICE_LABEL[r.role]}
          </span>
        </span>
      ),
      sortValue: (r) => r.guardName,
      searchValue: (r) => `${r.guardName} ${r.guardCode} ${ROLE_CHOICE_LABEL[r.role]} ${r.phone}`,
      printCell: (r) => `${r.guardName} (${r.guardCode}, ${ROLE_CHOICE_LABEL[r.role]})`,
    },
    {
      header: "Phone",
      cell: (r) => (
        <span className="block">
          <span className="flex items-center gap-1.5 font-medium">
            <Smartphone className="size-3.5 text-muted-foreground" /> {r.phone}
          </span>
          <span className="block text-xs text-muted-foreground">
            {r.system}
            {r.appVersion ? ` · ${appLabel(r.appVersion)}` : ""}
          </span>
          {r.sharedWith.length > 0 && (
            <span className="mt-0.5 flex items-center gap-1 text-xs font-medium text-amber-700">
              <AlertTriangle className="size-3" /> Also used by {r.sharedWith.join(", ")}
            </span>
          )}
        </span>
      ),
      sortValue: (r) => r.phone,
      printCell: (r) => `${r.phone} (${r.system})`,
    },
    {
      header: "Location",
      cell: (r) => (
        <span className={cn("inline-flex items-center gap-1 text-sm", r.permission === "always" && r.gps !== false ? "text-emerald-700" : "text-amber-700")}>
          {r.permission === "always" && r.gps !== false ? <MapPin className="size-3.5" /> : <MapPinOff className="size-3.5" />}
          {r.gps === false ? "GPS off" : r.permission === "always" ? "All the time" : r.permission === "foreground" ? "Only while open" : r.permission === "denied" ? "Denied" : "Unknown"}
        </span>
      ),
      sortValue: (r) => r.permission ?? "",
      printCell: (r) => r.permission ?? "-",
    },
    {
      header: "Battery saver",
      cell: (r) =>
        r.batteryOptimized === true ? (
          <span className="text-sm font-medium text-amber-700">On · may stop tracking</span>
        ) : r.batteryOptimized === false ? (
          <span className="text-sm text-emerald-700">Unrestricted</span>
        ) : (
          <span className="text-sm text-muted-foreground">-</span>
        ),
      sortValue: (r) => (r.batteryOptimized ? 0 : 1),
      printCell: (r) => (r.batteryOptimized === true ? "On" : r.batteryOptimized === false ? "Unrestricted" : "-"),
    },
    {
      header: "Battery",
      className: "tabular-nums",
      cell: (r) =>
        r.battery == null ? (
          "-"
        ) : (
          <span className={cn("inline-flex items-center gap-1", r.battery <= 20 && !r.charging && "font-semibold text-rose-600")}>
            {r.charging && <BatteryCharging className="size-3.5" />}
            {r.battery}%
          </span>
        ),
      sortValue: (r) => r.battery ?? -1,
      printCell: (r) => (r.battery == null ? "-" : `${r.battery}%`),
    },
    {
      header: "Last seen",
      cell: (r) => <span className="tabular-nums">{istDateTime(r.lastSeenAt)}</span>,
      sortValue: (r) => r.lastSeenAt,
      printCell: (r) => istDateTime(r.lastSeenAt),
    },
    {
      header: "State",
      cell: (r) => <StatusPill status={r.status} />,
      sortValue: (r) => ({ pending: 0, blocked: 1, approved: 2 })[r.status],
      printCell: (r) => r.status,
    },
    {
      header: "",
      noPrint: true,
      className: "text-right",
      cell: (r) => (
        <span className="inline-flex gap-1.5">
          {r.status !== "approved" && (
            <Button size="sm" disabled={pending} onClick={() => run(() => setDeviceStatus(r.id, "approved"), "Phone approved")}>
              <Check data-icon="inline-start" /> Approve
            </Button>
          )}
          {r.status !== "blocked" && (
            <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => setDeviceStatus(r.id, "blocked"), "Phone blocked")}>
              <X data-icon="inline-start" /> Block
            </Button>
          )}
          <ConfirmDialog
            trigger={
              <Button size="icon-sm" variant="ghost" aria-label="Forget this phone" disabled={pending}>
                <Trash2 />
              </Button>
            }
            title="Forget this phone?"
            description={`${r.guardName}'s ${r.phone} registers again, as new, the next time they sign in on it.`}
            confirmLabel="Forget phone"
            destructive
            successMessage="Phone forgotten"
            onConfirm={async () => {
              const res = await removeDevice(r.id);
              if (!res.ok) throw new Error(res.error ?? "That did not work.");
            }}
          />
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {flagged.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-amber-300/60 bg-amber-50/60 dark:bg-amber-500/5">
          <header className="flex items-center gap-2 border-b border-amber-300/50 px-4 py-3">
            <AlertTriangle className="size-4 text-amber-700" />
            <h2 className="font-semibold">Check-ins held because of the phone · {flagged.length}</h2>
          </header>
          <ul className="divide-y divide-amber-300/40">
            {flagged.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">
                    {f.guardName} <span className="font-normal text-muted-foreground">at {f.siteName}</span>
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {istDateTime(f.checkInAt)} ·{" "}
                    {f.flag === "shared_device" && f.owners.length ? (
                      <span className="font-semibold text-amber-800">
                        {f.owners.length === 1 ? `${f.owners[0]}'s phone` : `phone used by ${f.owners.join(", ")}`}
                      </span>
                    ) : (
                      (FLAG_TEXT[f.flag] ?? f.flag)
                    )}
                    {f.phone ? ` · ${f.phone}` : ""}
                  </span>
                </span>
                <Button size="sm" disabled={pending} onClick={() => run(() => reviewFlaggedPunch(f.id, true), "Check-in accepted")}>
                  <Check data-icon="inline-start" /> Accept
                </Button>
                <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => reviewFlaggedPunch(f.id, false), "Check-in rejected")}>
                  <X data-icon="inline-start" /> Reject
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* By role, as on Users: every role always shown, with its count (0 too). */}
      <div className="scrollbar-none -mx-1 flex gap-1.5 overflow-x-auto px-1">
        {DEVICE_TABS.map((t) => {
          const count = t.value === "all" ? devices.length : devices.filter((d) => d.role === t.value).length;
          const active = tab === t.value;
          return (
            <button
              key={t.value}
              type="button"
              onClick={() => setTab(t.value)}
              aria-pressed={active}
              className={cn(
                "press flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
                active ? "border-transparent bg-brand-gradient-strong text-white shadow-sm" : "border-app-line bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
              <span className={cn("rounded-full px-1.5 text-xs tabular-nums", active ? "bg-white/20" : "bg-muted")}>{count}</span>
            </button>
          );
        })}
      </div>

      <DataTable
        title={`${shown.length} phone${shown.length === 1 ? "" : "s"}`}
        columns={columns}
        data={shown}
        getRowKey={(r) => r.id}
        printTitle="Devices"
        searchPlaceholder="Search anything: name, code, phone, build, battery…"
        emptyMessage="No phones here yet. A phone appears the first time someone signs in to the app on it."
        rowClassName={(r) => (r.status === "pending" ? "bg-amber-50/70 dark:bg-amber-500/10" : undefined)}
        onRowClick={(r) => setOpenId(r.id)}
      />

      <PreviewDialog open={!!open} onClose={() => setOpenId(null)} label="Phone" wide>
        {open && (
          <>
            <PreviewHero
              icon={Smartphone}
              title={open.phone}
              tone={open.status === "blocked" ? "rose" : open.status === "pending" || open.sharedWith.length ? "amber" : "brand"}
              meta={
                <span>
                  {open.system}
                  {open.appVersion ? ` · ${appLabel(open.appVersion)}` : ""}
                </span>
              }
              badge={
                <>
                  <HeroPill>{open.status === "approved" ? "Approved" : open.status === "pending" ? "Waiting for approval" : "Blocked"}</HeroPill>
                  {open.sharedWith.length > 0 && <HeroPill>Shared with {open.sharedWith.length}</HeroPill>}
                </>
              }
            />
            <PreviewBody>
              <StatGrid>
                <Stat icon={ShieldCheck} label="Registered to" tone="text-primary-ink">
                  <button type="button" onClick={() => setPersonId(open.profileId)} className="text-left hover:underline">
                    {open.guardName}
                  </button>
                </Stat>
                <Stat icon={MapPin} label="Location" tone={open.permission === "always" ? "text-emerald-700" : "text-amber-700"}>
                  {open.permission === "always" ? "All the time" : open.permission === "foreground" ? "While open" : open.permission ? "Off" : "-"}
                </Stat>
                <Stat icon={open.charging ? BatteryCharging : Battery} label="Battery" tone={open.battery != null && open.battery <= 20 ? "text-rose-600" : "text-foreground"}>
                  {open.battery != null ? `${open.battery}%` : "-"}
                </Stat>
                <Stat icon={Clock} label="Last seen">
                  {istDateTime(open.lastSeenAt).split(", ").pop()}
                </Stat>
              </StatGrid>

              <Section title={`People on this phone · ${open.people.length}`}>
                <p className="mb-2 text-xs text-muted-foreground">
                  Matched by the phone&apos;s own device ID, which stays the same when someone else signs in on it.
                </p>
                <ul className="divide-y divide-app-line-soft rounded-xl border border-app-line-soft">
                  {open.people.map((p) => (
                    <li
                      key={`${p.code}-${p.firstSeenAt}`}
                      onClick={() => setPersonId(p.id)}
                      className="flex cursor-pointer flex-wrap items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-muted/60"
                    >
                      <span className={cn("relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-full text-xs font-semibold", p.self ? "bg-primary/15 text-primary-ink" : "bg-amber-100 text-amber-800")}>
                        {p.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}
                        <DpImg id={p.id} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">
                          {p.name} {p.self && <span className="text-xs font-normal text-muted-foreground">(this row)</span>}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          <span className="font-mono">{p.code}</span> · first signed in {istDateTime(p.firstSeenAt)} · last {istDateTime(p.lastSeenAt)}
                        </span>
                      </span>
                      <StatusPill status={p.status === "approved" ? "approved" : p.status === "pending" ? "pending" : "rejected"} label={p.status === "approved" ? "Approved" : p.status === "pending" ? "Pending" : "Blocked"} />
                    </li>
                  ))}
                </ul>
              </Section>

              <Section title="Checked in from this phone · last 30 days">
                {open.checkIns.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No check-ins from this phone in the last 30 days.</p>
                ) : (
                  <ul className="divide-y divide-app-line-soft rounded-xl border border-app-line-soft">
                    {open.checkIns.map((c) => (
                      <li key={c.code} onClick={() => setPersonId(c.id)} className="flex cursor-pointer items-center gap-3 px-3.5 py-2.5 text-sm transition-colors hover:bg-muted/60">
                        <span className="relative grid size-7 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-muted-foreground">
                          <Users className="size-3.5" />
                          <DpImg id={c.id} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="font-medium">{c.name}</span> <span className="font-mono text-xs text-muted-foreground">{c.code}</span>
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {c.count} check-in{c.count === 1 ? "" : "s"} · last {istDateTime(c.lastAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </PreviewBody>
            <PreviewActions>
              {open.status !== "approved" && (
                <Button size="sm" disabled={pending} onClick={() => run(() => setDeviceStatus(open.id, "approved"), `${open.phone} approved for ${open.guardName}`)}>
                  <Check data-icon="inline-start" /> Approve
                </Button>
              )}
              {open.status !== "blocked" && (
                <Button variant="outline" size="sm" disabled={pending} onClick={() => run(() => setDeviceStatus(open.id, "blocked"), `${open.phone} blocked`)}>
                  <X data-icon="inline-start" /> Block
                </Button>
              )}
            </PreviewActions>
          </>
        )}
      </PreviewDialog>

      {/* A person from the phone popup: their profile, over it. */}
      <PersonPreviewDialog personId={personId} onClose={() => setPersonId(null)} />
    </div>
  );
}
