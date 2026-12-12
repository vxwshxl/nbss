"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Building2,
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock,
  MapPinned,
  UserRoundPlus,
  UserRoundX,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";

import {
  addShift,
  approveOffRoster,
  cancelShift,
  endPosting,
  savePosting,
  setHeadcount,
} from "@/app/console/roster/actions";
import {
  FLUSH_TABLE,
  HeroPill,
  PhoneLink,
  PreviewActions,
  PreviewBody,
  PreviewDialog,
  PreviewHero,
  Section,
  Stat,
  StatGrid,
  ago,
  rowProps,
} from "@/components/console/preview-kit";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { TimePicker } from "@/components/ui/time-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/ui/panel";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/ui/status-pill";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SHIFT_TYPES, shiftTypeFor, shiftTypeLabel } from "@nbss/shared/shifts";

import { BreaksEditor, breaksFit } from "@/components/console/breaks-editor";
import { WEEKDAYS, clock, datesLabel, dayHeading, daysLabel, hoursLabel, istDay, type Break } from "@/lib/roster";
import { DpImg } from "@/components/dp";
import { initials } from "@/lib/ui/initials";
import { cn } from "@/lib/utils";

export type RosterSite = {
  id: string;
  name: string;
  client: string | null;
  district: string | null;
  required: number | null;
  posted: {
    postingId: string;
    guardId: string;
    name: string;
    code: string;
    phone: string | null;
    starts: string;
    ends: string;
    days: number[];
    /** Set for a dated posting: exactly these IST dates. */
    dates: string[] | null;
    /** Times off inside the hours: each part of the day is its own duty. */
    breaks: Break[];
    onDuty: boolean;
  }[];
  onDuty: number;
  notArrived: number;
  week: { date: string; count: number }[];
};

export type RosterShift = {
  shiftType: string | null;
  /** The guard this shift's guard is covering, when it is a replacement. */
  replacing: string | null;
  id: string;
  siteId: string;
  guardId: string;
  guardName: string;
  guardCode: string;
  guardPhone: string | null;
  startsAt: string;
  endsAt: string;
  date: string;
  status: string;
  cover: boolean;
  notArrived: boolean;
  /** Not started yet, so it can still be cancelled. */
  upcoming: boolean;
};

export type RosterGuard = {
  id: string;
  name: string;
  code: string;
  phone: string | null;
  /** What they do on site: the roster posts all three. */
  kind: PostKind;
  /** Their weekly post, if any. */
  posting: { siteId: string; starts: string; ends: string; days: number[]; breaks: Break[] } | null;
  /** How many dated posts they hold. */
  dated: number;
};

type OffRoster = {
  id: string;
  guardId: string;
  guardName: string;
  guardCode: string;
  guardPhone: string | null;
  siteName: string;
  checkInAt: string;
};

function time(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
}

/** Milliseconds from now until a moment. */
function msUntil(iso: string): number {
  return new Date(iso).getTime() - Date.now();
}

/** "in 45 min", "in 3 h 10 min". */
function startsIn(iso: string): string {
  const m = Math.max(0, Math.round(msUntil(iso) / 60_000));
  return m < 60 ? `in ${m} min` : `in ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

/** Green when the day is covered, amber when short, grey when nothing is set. */
function cellTone(count: number, required: number | null) {
  if (!required) return count ? "bg-sky-50 text-sky-800 border-sky-200" : "bg-muted/40 text-muted-foreground border-transparent";
  if (count >= required) return "bg-emerald-50 text-emerald-800 border-emerald-200";
  if (count === 0) return "bg-rose-50 text-rose-700 border-rose-200";
  return "bg-amber-50 text-amber-800 border-amber-200";
}

function Pick({
  id,
  label,
  value,
  onChange,
  options,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string; note?: string }[];
  placeholder: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="h-10 w-full">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value} description={o.note}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export type PostKind = "guard" | "housekeeping" | "supervisor" | "field_officer" | "guard_reliever";
const KIND_LABEL: Record<PostKind, string> = { guard: "Guard", housekeeping: "Housekeeper", supervisor: "Supervisor", field_officer: "Field Officer", guard_reliever: "Guard Reliever" };

type PostingDraft = {
  /** Whose list the person picker shows. */
  kind?: PostKind;
  guardId: string;
  siteId: string;
  starts: string;
  ends: string;
  days: number[];
  /** Null for a weekly post; the chosen dates for a dated one. */
  dates: string[] | null;
  /** The dated post being edited. */
  postingId?: string;
  /** Times off inside the hours. */
  breaks: Break[];
  /** Opened from "Edit hours": the same guard at the same site, new times. */
  hoursOnly?: boolean;
};
type CoverDraft = { guardId: string; siteId: string; date: string; starts: string; ends: string };

export function RosterWorkspace({
  sites,
  shifts,
  guards,
  days,
  notArrived,
  offRoster,
  canEdit,
}: {
  sites: RosterSite[];
  shifts: RosterShift[];
  guards: RosterGuard[];
  days: string[];
  notArrived: RosterShift[];
  offRoster: OffRoster[];
  canEdit: boolean;
}) {
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const [siteId, setSiteId] = useState<string | null>(params.get("open"));
  const [day, setDay] = useState<{ siteId: string; date: string } | null>(null);
  const [posting, setPosting] = useState<PostingDraft | null>(() => {
    const g = params.get("guard");
    const found = g ? guards.find((x) => x.id === g) : null;
    return found
      ? {
          guardId: found.id,
          siteId: found.posting?.siteId ?? "",
          starts: found.posting?.starts.slice(0, 5) ?? "20:00",
          ends: found.posting?.ends.slice(0, 5) ?? "08:00",
          days: found.posting?.days ?? [1, 2, 3, 4, 5, 6, 7],
          dates: null,
          breaks: found.posting?.breaks ?? [],
          // From a person's "Edit hours": the same post, new times.
          hoursOnly: params.get("hours") === "1" && !!found.posting,
        }
      : null;
  });
  const [cover, setCover] = useState<CoverDraft | null>(null);
  const [headcount, setHeadcountDraft] = useState("");

  const site = sites.find((s) => s.id === siteId) ?? null;
  const daySite = day ? sites.find((s) => s.id === day.siteId) : null;
  const dayShifts = day ? shifts.filter((s) => s.siteId === day.siteId && s.date === day.date) : [];
  const siteName = (id: string) => sites.find((s) => s.id === id)?.name ?? "-";

  function openSite(id: string) {
    const s = sites.find((x) => x.id === id);
    setHeadcountDraft(s?.required ? String(s.required) : "");
    setSiteId(id);
  }

  function run(fn: () => Promise<{ ok: boolean; error?: string; note?: string }>, success: string, after?: () => void) {
    start(async () => {
      const res = await fn();
      if (!res.ok) {
        toast.error(res.error ?? "That did not go through.");
        return;
      }
      toast.success(res.note ?? success);
      after?.();
    });
  }

  function newPosting(preset: Partial<PostingDraft> = {}) {
    const g = preset.guardId ? guards.find((x) => x.id === preset.guardId) : null;
    setPosting({
      guardId: preset.guardId ?? "",
      siteId: preset.siteId ?? g?.posting?.siteId ?? "",
      starts: g?.posting?.starts.slice(0, 5) ?? "20:00",
      ends: g?.posting?.ends.slice(0, 5) ?? "08:00",
      days: g?.posting?.days ?? [1, 2, 3, 4, 5, 6, 7],
      dates: null,
      breaks: g?.posting?.breaks ?? [],
      ...preset,
    });
  }

  // Shifts due in the next twelve hours, soonest first: who to expect, where and when.
  const upNext = shifts
    .filter((s) => s.upcoming && msUntil(s.startsAt) < 12 * 3_600_000)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .slice(0, 6);
  // Supervisors are posted when needed, so they are not listed as waiting for a post.
  const unposted = guards.filter((g) => g.kind !== "supervisor" && !g.posting && !g.dated);

  return (
    <>
      <div className="flex flex-wrap justify-end gap-2">
        {canEdit && (
          <>
            <Button variant="outline" onClick={() => setCover({ guardId: "", siteId: "", date: istDay(0), starts: "20:00", ends: "08:00" })}>
              <CalendarPlus data-icon="inline-start" />
              Add a cover shift
            </Button>
            <Button onClick={() => newPosting()}>
              <UserRoundPlus data-icon="inline-start" />
              Post
            </Button>
          </>
        )}
      </div>

      {(notArrived.length > 0 || offRoster.length > 0 || upNext.length > 0) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {notArrived.length > 0 && (
            <Panel tone="rose" title={`Not arrived · ${notArrived.length}`} icon={UserRoundX} bodyClassName="p-0 sm:p-0">
              <ul className="divide-y divide-app-line-soft">
                {notArrived.map((s) => (
                  <li key={s.id} className="flex items-center gap-3 px-6 py-3">
                    <span className="relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-rose-50 text-xs font-semibold text-rose-700">
                      {initials(s.guardName)}
                      <DpImg id={s.guardId} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{s.guardName}</span>
                      <span className="block text-xs text-muted-foreground">
                        {siteName(s.siteId)} · due {time(s.startsAt)} · {ago(s.startsAt).replace(" ago", " late")}
                      </span>
                    </span>
                    <PhoneLink phone={s.guardPhone} className="text-sm" />
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {offRoster.length > 0 && (
            <Panel tone="amber" title={`Off-roster check-ins · ${offRoster.length}`} icon={CircleHelp} bodyClassName="p-0 sm:p-0">
              <ul className="divide-y divide-app-line-soft">
                {offRoster.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 px-6 py-3">
                    <span className="relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-amber-50 text-xs font-semibold text-amber-800">
                      {initials(a.guardName)}
                      <DpImg id={a.guardId} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{a.guardName}</span>
                      <span className="block text-xs text-muted-foreground">
                        At {a.siteName} since {time(a.checkInAt)}, not rostered there
                      </span>
                    </span>
                    <Button asChild variant="ghost" size="sm">
                      <Link href={`/console/attendance?record=${a.id}`}>Open</Link>
                    </Button>
                    {canEdit && (
                      <Button size="sm" disabled={pending} onClick={() => run(() => approveOffRoster(a.id), `${a.guardName}'s check-in approved`)}>
                        <CheckCircle2 data-icon="inline-start" />
                        Approve
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {upNext.length > 0 && (
            <Panel tone="sky" title={`Starting next · ${upNext.length}`} icon={Clock} bodyClassName="p-0 sm:p-0">
              <ul className="divide-y divide-app-line-soft">
                {upNext.map((s) => (
                  <li key={s.id} className="flex items-center gap-3 px-6 py-3">
                    <span className="relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-sky-50 text-xs font-semibold text-sky-700">
                      {initials(s.guardName)}
                      <DpImg id={s.guardId} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{s.guardName}</span>
                      <span className="block text-xs text-muted-foreground">
                        {siteName(s.siteId)} · {time(s.startsAt)} - {time(s.endsAt)}
                        {s.cover ? " · cover" : ""}
                      </span>
                    </span>
                    <span suppressHydrationWarning className="shrink-0 text-xs font-medium tabular-nums text-sky-700">
                      {startsIn(s.startsAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      )}

      <Panel tone="emerald" title="Sites and the week ahead" icon={CalendarRange} bodyClassName="p-0 sm:p-0">
        <div className="overflow-x-auto">
          <Table className={FLUSH_TABLE}>
            <TableHeader>
              <TableRow>
                <TableHead>Site</TableHead>
                <TableHead>Posted guards</TableHead>
                <TableHead className="text-center">On duty now</TableHead>
                {days.map((d, i) => {
                  const h = dayHeading(d);
                  return (
                    <TableHead key={d} className="text-center">
                      <span className="block text-[11px] leading-tight">{i === 0 ? "Today" : h.weekday}</span>
                      <span className="block text-[11px] leading-tight font-normal text-muted-foreground">{h.day}</span>
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {sites.map((s) => (
                <TableRow key={s.id} {...rowProps(() => openSite(s.id))}>
                  <TableCell>
                    <span className="block font-medium">{s.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {s.required ? `Needs ${s.required} on duty` : "Needs not set"}{s.district ? ` · ${s.district}` : ""}
                    </span>
                  </TableCell>
                  <TableCell>
                    {s.posted.length === 0 ? (
                      <span className="text-sm text-muted-foreground">Nobody posted</span>
                    ) : (
                      <span className="flex items-center gap-2">
                        <span className="flex -space-x-2">
                          {s.posted.slice(0, 4).map((p) => (
                            <span
                              key={p.guardId}
                              title={p.name}
                              className={cn(
                                "relative flex size-8 items-center justify-center overflow-hidden rounded-full border-2 border-card text-[10px] font-semibold",
                                p.onDuty ? "bg-emerald-100 text-emerald-800" : "bg-muted text-muted-foreground",
                              )}
                            >
                              {initials(p.name)}
                              <DpImg id={p.guardId} />
                            </span>
                          ))}
                        </span>
                        <span className="text-sm text-muted-foreground">{s.posted.length}</span>
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-center">
                    <span
                      className={cn(
                        "inline-flex min-w-14 justify-center rounded-full px-2.5 py-1 text-sm font-semibold tabular-nums",
                        s.required ? (s.onDuty >= s.required ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800") : "bg-muted text-foreground",
                      )}
                    >
                      {s.onDuty}
                      {s.required ? ` / ${s.required}` : ""}
                    </span>
                    {s.notArrived > 0 && <span className="mt-1 block text-[11px] font-medium text-rose-600">{s.notArrived} not arrived</span>}
                  </TableCell>
                  {s.week.map((w) => (
                    <TableCell key={w.date} className="px-1 text-center">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDay({ siteId: s.id, date: w.date });
                        }}
                        className={cn(
                          "inline-flex h-9 w-12 items-center justify-center rounded-lg border text-sm font-semibold tabular-nums transition hover:scale-105",
                          cellTone(w.count, s.required),
                        )}
                        title={`${w.count} ${w.count === 1 ? "guard" : "guards"} rostered${s.required ? `, ${s.required} needed on duty at once` : ""}`}
                      >
                        {w.count}
                        {s.required ? <span className="text-[10px] font-normal opacity-70">/{s.required}</span> : null}
                      </button>
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Panel>

      {unposted.length > 0 && <Unposted guards={unposted} canEdit={canEdit} onPost={(id) => newPosting({ guardId: id })} />}

      {/* ─────────────────────────────────────────── a site's staffing */}
      <PreviewDialog open={!!site} onClose={() => setSiteId(null)} label="Site staffing" wide>
        {site && (
          <>
            <PreviewHero
              icon={Building2}
              tone={site.required && site.onDuty < site.required ? "amber" : "brand"}
              title={site.name}
              meta={<span>{site.client ?? "No client recorded"}</span>}
              badge={
                <>
                  <HeroPill>{site.required ? `Needs ${site.required}` : "Needs not set"}</HeroPill>
                  <HeroPill>{site.onDuty} on duty</HeroPill>
                  {site.notArrived > 0 && <HeroPill>{site.notArrived} not arrived</HeroPill>}
                </>
              }
            />
            <PreviewBody>
              <StatGrid>
                <Stat icon={Users} label="Needs on duty">
                  {site.required ?? "-"}
                </Stat>
                <Stat icon={UserRoundPlus} label="Posted here" tone="text-sky-700">
                  {site.posted.length}
                </Stat>
                <Stat icon={CheckCircle2} label="On duty now" tone="text-primary-ink">
                  {site.onDuty}
                </Stat>
                <Stat icon={UserRoundX} label="Not arrived" tone={site.notArrived ? "text-rose-600" : "text-foreground"}>
                  {site.notArrived}
                </Stat>
              </StatGrid>

              <Section title="Posted guards">
                {site.posted.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-app-line-soft px-4 py-5 text-center text-sm text-muted-foreground">
                    Nobody is posted here yet. Guards can still check in (first come, first served) but nothing
                    is rostered.
                  </p>
                ) : (
                  <ul className="divide-y divide-app-line-soft overflow-hidden rounded-xl border border-app-line-soft">
                    {site.posted.map((p) => (
                      <li key={p.postingId} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5">
                        <span className="relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent text-xs font-semibold text-accent-foreground">
                          {initials(p.name)}
                          <DpImg id={p.guardId} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium">
                            {p.name} <span className="font-mono text-xs font-normal text-muted-foreground">{p.code}</span>
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {hoursLabel(p.starts, p.ends, p.breaks)} · {p.dates ? datesLabel(p.dates) : daysLabel(p.days)}
                          </span>
                        </span>
                        <PhoneLink phone={p.phone} className="text-xs" />
                        <StatusPill status={p.onDuty ? "on_duty" : "checked_out"} label={p.onDuty ? "On duty" : "Off duty"} />
                        {canEdit && (
                          <span className="flex gap-1">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                newPosting({
                                  guardId: p.guardId,
                                  siteId: site.id,
                                  starts: p.starts.slice(0, 5),
                                  ends: p.ends.slice(0, 5),
                                  days: p.days,
                                  breaks: p.breaks,
                                  hoursOnly: true,
                                  ...(p.dates ? { dates: p.dates, postingId: p.postingId } : {}),
                                })
                              }
                            >
                              <Clock data-icon="inline-start" />
                              Edit hours
                            </Button>
                            {!p.dates && (
                              <Button size="sm" variant="ghost" onClick={() => newPosting({ guardId: p.guardId })}>
                                Move
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-muted-foreground"
                              disabled={pending}
                              onClick={() => run(() => endPosting(p.postingId), `${p.name} taken off the post`)}
                            >
                              <X className="size-3.5" />
                            </Button>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              <Section title="The next seven days · guards rostered each day">
                <div className="grid grid-cols-7 gap-2">
                  {site.week.map((w, i) => {
                    const h = dayHeading(w.date);
                    return (
                      <button
                        key={w.date}
                        type="button"
                        onClick={() => setDay({ siteId: site.id, date: w.date })}
                        className={cn("rounded-xl border px-2 py-2.5 text-center transition hover:scale-[1.03]", cellTone(w.count, site.required))}
                      >
                        <span className="block text-[11px] font-medium">{i === 0 ? "Today" : h.weekday}</span>
                        <span className="block text-lg font-bold tabular-nums">{w.count}</span>
                        <span className="block text-[10px] font-medium opacity-75">
                          {site.required ? `rostered · ${site.required} needed` : "rostered"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </Section>

              {canEdit && (
                <Section title="Guards needed on duty at once">
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min={1}
                      max={500}
                      value={headcount}
                      onChange={(e) => setHeadcountDraft(e.target.value)}
                      className="h-10 w-28"
                      aria-label="Guards needed"
                    />
                    <Button
                      variant="outline"
                      disabled={pending}
                      onClick={() => run(() => setHeadcount(site.id, headcount ? Number(headcount) : null), "Headcount saved")}
                    >
                      Save
                    </Button>
                    <span className="text-xs text-muted-foreground">Usually what the client’s contract says.</span>
                  </div>
                </Section>
              )}
            </PreviewBody>
            <PreviewActions>
              <Button asChild variant="outline" size="sm" className="mr-auto">
                <Link href={`/console/sites?site=${site.id}`}>
                  <MapPinned data-icon="inline-start" />
                  Site & fence
                </Link>
              </Button>
              {canEdit && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCover({ guardId: "", siteId: site.id, date: istDay(0), starts: "20:00", ends: "08:00" })}
                  >
                    <CalendarPlus data-icon="inline-start" />
                    Add a cover shift
                  </Button>
                  <Button size="sm" onClick={() => newPosting({ siteId: site.id })}>
                    <UserRoundPlus data-icon="inline-start" />
                    Post a guard here
                  </Button>
                </>
              )}
            </PreviewActions>
          </>
        )}
      </PreviewDialog>

      {/* ─────────────────────────────────────────── one day at one site */}
      <PreviewDialog open={!!day} onClose={() => setDay(null)} label="Shifts that day">
        {day && daySite && (
          <>
            <PreviewHero
              icon={CalendarDays}
              title={daySite.name}
              meta={
                <span>
                  {dayHeading(day.date).weekday} {dayHeading(day.date).day}
                </span>
              }
              badge={
                <HeroPill>
                  {dayShifts.length} of {daySite.required ?? "-"} rostered
                </HeroPill>
              }
            />
            <PreviewBody>
              {dayShifts.length === 0 ? (
                <p className="rounded-xl border border-dashed border-app-line-soft px-4 py-6 text-center text-sm text-muted-foreground">
                  Nobody is rostered here that day.
                </p>
              ) : (
                <ul className="divide-y divide-app-line-soft overflow-hidden rounded-xl border border-app-line-soft">
                  {dayShifts.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5">
                      <Clock className="size-4 text-muted-foreground" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">
                          {s.guardName} {s.cover && <span className="ml-1 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">Cover</span>}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {shiftTypeLabel(s.shiftType) ? `${shiftTypeLabel(s.shiftType)} · ` : ""}
                          {time(s.startsAt)} - {time(s.endsAt)}
                          {s.replacing ? ` · replacing ${s.replacing}` : ""}
                        </span>
                      </span>
                      <PhoneLink phone={s.guardPhone} className="text-xs" />
                      {s.notArrived ? (
                        <StatusPill label="Not arrived" tone="rose" />
                      ) : (
                        <StatusPill status={s.status === "in_progress" ? "on_duty" : s.status} />
                      )}
                      {canEdit && (s.upcoming || s.notArrived || s.status === "in_progress") && (
                        <Button size="sm" variant="outline" asChild>
                          <Link href={`/console/replacements?guard=${s.guardId}&shift=${s.id}`}>Replace</Link>
                        </Button>
                      )}
                      {canEdit && s.upcoming && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={() => run(() => cancelShift(s.id), "Shift cancelled")}
                        >
                          Cancel
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </PreviewBody>
            {canEdit && (
              <PreviewActions>
                <Button
                  size="sm"
                  onClick={() => setCover({ guardId: "", siteId: day.siteId, date: day.date, starts: "20:00", ends: "08:00" })}
                >
                  <CalendarPlus data-icon="inline-start" />
                  Add a cover shift
                </Button>
              </PreviewActions>
            )}
          </>
        )}
      </PreviewDialog>

      {/* ─────────────────────────────────────────── post a guard */}
      <PreviewDialog open={!!posting} onClose={() => setPosting(null)} label="Post a guard">
        {posting && (
          <>
            <PreviewHero
              icon={UserRoundPlus}
              title={
                posting.hoursOnly
                  ? `Hours · ${guards.find((g) => g.id === posting.guardId)?.name ?? "guard"}`
                  : posting.postingId
                  ? "Edit dated post"
                  : !posting.dates && guards.find((g) => g.id === posting.guardId)?.posting
                    ? `Move a ${KIND_LABEL[posting.kind ?? guards.find((g) => g.id === posting.guardId)?.kind ?? "guard"].toLowerCase()}`
                    : `Post a ${KIND_LABEL[posting.kind ?? guards.find((g) => g.id === posting.guardId)?.kind ?? "guard"].toLowerCase()}`
              }
              meta={
                <span>
                  {posting.hoursOnly
                    ? `At ${siteName(posting.siteId)}. New hours apply from now, to today's duty too: it ends at the new time and is checked out automatically then.`
                    : posting.dates
                    ? "A shift is written for each date you pick. The guard keeps any other posts."
                    : "Their shifts for the week are written from this, every week."}
                </span>
              }
            />
            <PreviewBody>
              {!posting.postingId && !posting.hoursOnly && (
                <div role="radiogroup" aria-label="Who is posted" className="mb-4 inline-flex rounded-full bg-muted/70 p-1 ring-1 ring-border/60">
                  {(["guard", "housekeeping", "supervisor", "field_officer", "guard_reliever"] as const).map((k) => {
                    const on = (posting.kind ?? guards.find((g) => g.id === posting.guardId)?.kind ?? "guard") === k;
                    return (
                      <button
                        key={k}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => setPosting({ ...posting, kind: k, guardId: guards.find((g) => g.id === posting.guardId)?.kind === k ? posting.guardId : "" })}
                        className={cn("rounded-full px-3.5 py-1.5 text-sm font-semibold transition-colors", on ? "bg-background shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}
                      >
                        {KIND_LABEL[k]}
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                {!posting.hoursOnly && (<>
                <Pick
                  id="posting-guard"
                  label={KIND_LABEL[posting.kind ?? guards.find((g) => g.id === posting.guardId)?.kind ?? "guard"]}
                  value={posting.guardId}
                  onChange={(v) => {
                    const g = guards.find((x) => x.id === v);
                    setPosting({
                      ...posting,
                      guardId: v,
                      ...(g?.posting && !posting.siteId ? { siteId: g.posting.siteId } : {}),
                    });
                  }}
                  placeholder={`Choose a ${KIND_LABEL[posting.kind ?? guards.find((g) => g.id === posting.guardId)?.kind ?? "guard"].toLowerCase()}…`}
                  options={guards
                    .filter((g) => g.kind === (posting.kind ?? guards.find((x) => x.id === posting.guardId)?.kind ?? "guard"))
                    .map((g) => ({
                      value: g.id,
                      label: g.name,
                      note: g.posting ? `now at ${siteName(g.posting.siteId)}` : g.dated ? `${g.dated} dated` : "no post",
                    }))}
                />
                <Pick
                  id="posting-site"
                  label="Site"
                  value={posting.siteId}
                  onChange={(v) => setPosting({ ...posting, siteId: v })}
                  placeholder="Choose a site…"
                  options={sites.map((s) => ({ value: s.id, label: s.name }))}
                />
                </>)}
                <ShiftTypePicker starts={posting.starts} ends={posting.ends} onPick={(a, b) => setPosting({ ...posting, starts: a, ends: b })} />
                <div className="flex flex-col gap-2">
                  <Label htmlFor="posting-starts">From</Label>
                  <TimePicker
                    id="posting-starts"
                    value={posting.starts}
                    onChange={(v) => setPosting({ ...posting, starts: v })}
                    className="h-10"
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="posting-ends">To</Label>
                  <TimePicker
                    id="posting-ends"
                    value={posting.ends}
                    onChange={(v) => setPosting({ ...posting, ends: v })}
                    className="h-10"
                  />
                </div>
                <div className="flex flex-col gap-2 sm:col-span-2">
                  <Label>Breaks</Label>
                  <BreaksEditor
                    starts={posting.starts}
                    ends={posting.ends}
                    breaks={posting.breaks}
                    onChange={(breaks) => setPosting({ ...posting, breaks })}
                  />
                </div>
                {!posting.postingId && !posting.hoursOnly && (
                  <div className="sm:col-span-2">
                    <Segmented
                      label="Repeat"
                      value={posting.dates ? "dates" : "weekly"}
                      onChange={(v) => setPosting({ ...posting, dates: v === "dates" ? [] : null })}
                      options={[
                        { value: "weekly", label: "Every week" },
                        { value: "dates", label: "On dates" },
                      ]}
                    />
                  </div>
                )}
                {posting.dates ? (
                  <div className="flex flex-col gap-2 sm:col-span-2">
                    <Label>Dates</Label>
                    <DatesPicker value={posting.dates} onChange={(dates) => setPosting({ ...posting, dates })} />
                    <p className="text-xs text-muted-foreground">
                      {posting.starts && posting.ends
                        ? `${clock(`${posting.starts}:00`)} to ${clock(`${posting.ends}:00`)}${posting.ends <= posting.starts ? ", ending the next morning" : ""} · ${datesLabel(posting.dates)}`
                        : "Set the times."}
                    </p>
                  </div>
                ) : (
                <div className="flex flex-col gap-2 sm:col-span-2">
                  <Label>Days</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAYS.map((d) => {
                      const on = posting.days.includes(d.value);
                      return (
                        <button
                          key={d.value}
                          type="button"
                          aria-pressed={on}
                          onClick={() =>
                            setPosting({
                              ...posting,
                              days: on ? posting.days.filter((x) => x !== d.value) : [...posting.days, d.value],
                            })
                          }
                          className={cn(
                            "h-9 w-12 rounded-lg border text-sm font-medium transition",
                            on ? "border-primary/40 bg-accent text-accent-foreground" : "border-app-line-soft text-muted-foreground hover:bg-muted",
                          )}
                        >
                          {d.short}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {posting.starts && posting.ends
                      ? `${clock(`${posting.starts}:00`)} to ${clock(`${posting.ends}:00`)}${posting.ends <= posting.starts ? ", ending the next morning" : ""} · ${daysLabel(posting.days)}`
                      : "Set the times."}
                  </p>
                </div>
                )}
              </div>
            </PreviewBody>
            <PreviewActions>
              <Button variant="outline" size="sm" onClick={() => setPosting(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={pending || !posting.guardId || !posting.siteId || posting.dates?.length === 0 || !breaksFit(posting.starts, posting.ends, posting.breaks)}
                onClick={() => run(() => savePosting(posting), "Posted", () => setPosting(null))}
              >
                <CheckCircle2 data-icon="inline-start" />
                {posting.hoursOnly ? "Save hours" : "Save post"}
              </Button>
            </PreviewActions>
          </>
        )}
      </PreviewDialog>

      {/* ─────────────────────────────────────────── a cover shift */}
      <PreviewDialog open={!!cover} onClose={() => setCover(null)} label="Add a cover shift">
        {cover && (
          <>
            <PreviewHero icon={CalendarPlus} title="Add a cover shift" meta={<span>A one-off: someone off sick, an event, an extra night.</span>} />
            <PreviewBody>
              <div className="grid gap-4 sm:grid-cols-2">
                <Pick
                  id="cover-guard"
                  label="Guard"
                  value={cover.guardId}
                  onChange={(v) => setCover({ ...cover, guardId: v })}
                  placeholder="Choose a guard…"
                  options={guards.map((g) => ({
                    value: g.id,
                    label: g.name,
                    note: g.posting ? `posted at ${siteName(g.posting.siteId)}` : "free",
                  }))}
                />
                <Pick
                  id="cover-site"
                  label="Site"
                  value={cover.siteId}
                  onChange={(v) => setCover({ ...cover, siteId: v })}
                  placeholder="Choose a site…"
                  options={sites.map((s) => ({ value: s.id, label: s.name }))}
                />
                <ShiftTypePicker starts={cover.starts} ends={cover.ends} onPick={(a, b) => setCover({ ...cover, starts: a, ends: b })} />
                <div className="flex flex-col gap-2">
                  <Label htmlFor="cover-date">Date</Label>
                  <DatePicker id="cover-date" value={cover.date} onChange={(v) => setCover({ ...cover, date: v })} className="h-10" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="cover-starts">From</Label>
                    <TimePicker id="cover-starts" value={cover.starts} onChange={(v) => setCover({ ...cover, starts: v })} className="h-10" />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="cover-ends">To</Label>
                    <TimePicker id="cover-ends" value={cover.ends} onChange={(v) => setCover({ ...cover, ends: v })} className="h-10" />
                  </div>
                </div>
              </div>
            </PreviewBody>
            <PreviewActions>
              <Button variant="outline" size="sm" onClick={() => setCover(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={pending || !cover.guardId || !cover.siteId}
                onClick={() => run(() => addShift(cover), "Cover shift added", () => setCover(null))}
              >
                <CalendarPlus data-icon="inline-start" />
                Add shift
              </Button>
            </PreviewActions>
          </>
        )}
      </PreviewDialog>
    </>
  );
}


/** Morning, Evening, Night or 24 Hours: one tap fills both times. "Custom" is any other window. */
function ShiftTypePicker({ starts, ends, onPick }: { starts: string; ends: string; onPick: (starts: string, ends: string) => void }) {
  const current = shiftTypeFor(starts, ends);
  return (
    <div className="flex flex-col gap-2 sm:col-span-2">
      <Label>Shift</Label>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
        {SHIFT_TYPES.map((t) => (
          <button
            key={t.code}
            type="button"
            aria-pressed={current === t.code}
            onClick={() => onPick(t.starts, t.ends)}
            className={cn(
              "flex flex-col items-start rounded-xl border px-3 py-2 text-left transition",
              current === t.code ? "border-primary/50 bg-accent text-accent-foreground" : "border-app-line-soft hover:bg-muted",
            )}
          >
            <span className="text-sm font-semibold">{t.label}</span>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {clock(`${t.starts}:00`)}-{clock(`${t.ends}:00`)}
            </span>
          </button>
        ))}
        <span
          className={cn(
            "flex flex-col items-start rounded-xl border px-3 py-2",
            current === null ? "border-primary/50 bg-accent text-accent-foreground" : "border-dashed border-app-line-soft text-muted-foreground",
          )}
        >
          <span className="text-sm font-semibold">Custom</span>
          <span className="text-[11px]">Set the times below</span>
        </span>
      </div>
    </div>
  );
}

/** Two or three choices side by side, one on. */
function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-xl border-2 border-border bg-muted p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-8 rounded-lg px-3.5 text-sm font-semibold transition",
            value === o.value ? "bg-elevated text-foreground shadow-e1" : "text-secondary-fg hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * A month calendar where each tap adds or removes a date. Shift-tap fills every
 * date between the last one tapped and this one, for a run of nights.
 */
function DatesPicker({ value, onChange }: { value: string[]; onChange: (dates: string[]) => void }) {
  const today = istDay(0);
  const [month, setMonth] = useState(() => (value[0] ?? today).slice(0, 7));
  const [anchor, setAnchor] = useState<string | null>(null);
  const picked = new Set(value);

  const [y, m] = month.split("-").map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array<null>(lead).fill(null), ...Array.from({ length }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];
  const shift = (n: number) => {
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setMonth(d.toISOString().slice(0, 7));
  };
  const title = first.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

  function toggle(date: string, range: boolean) {
    if (range && anchor) {
      const [a, b] = [anchor, date].sort() as [string, string];
      const next = new Set(picked);
      for (let d = new Date(`${a}T00:00:00Z`); d.toISOString().slice(0, 10) <= b; d.setUTCDate(d.getUTCDate() + 1)) {
        const iso = d.toISOString().slice(0, 10);
        if (iso >= today) next.add(iso);
      }
      onChange([...next].sort());
    } else {
      onChange(picked.has(date) ? value.filter((d) => d !== date) : [...value, date].sort());
    }
    setAnchor(date);
  }

  return (
    <div className="rounded-2xl border-2 border-border p-3">
      <div className="mb-2 flex items-center justify-between">
        <button type="button" onClick={() => shift(-1)} disabled={month <= today.slice(0, 7)} className="grid size-8 place-items-center rounded-lg hover:bg-muted disabled:opacity-30" aria-label="Previous month">
          <ChevronLeft className="size-4" />
        </button>
        <p className="text-sm font-semibold">{title}</p>
        <button type="button" onClick={() => shift(1)} className="grid size-8 place-items-center rounded-lg hover:bg-muted" aria-label="Next month">
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((d) => (
          <span key={d.value} className="py-1 text-[11px] font-semibold text-muted-foreground">
            {d.short}
          </span>
        ))}
        {cells.map((date, i) =>
          date ? (
            <button
              key={date}
              type="button"
              disabled={date < today}
              aria-pressed={picked.has(date)}
              onClick={(e) => toggle(date, e.shiftKey)}
              className={cn(
                "h-9 rounded-lg text-sm font-medium tabular-nums transition disabled:opacity-30",
                picked.has(date) ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                date === today && !picked.has(date) && "ring-2 ring-primary/40 ring-inset",
              )}
            >
              {Number(date.slice(8))}
            </button>
          ) : (
            <span key={`pad-${i}`} />
          ),
        )}
      </div>
      <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
        <span>Shift-click to fill a run of dates.</span>
        {value.length > 0 && (
          <button type="button" onClick={() => onChange([])} className="font-semibold text-foreground hover:underline">
            Clear
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Guards with no post, as a short searchable list rather than a wall of names: the
 * first eight, a search, and "Show all" for the rest. Each row posts that guard.
 */
function Unposted({ guards, canEdit, onPost }: { guards: { id: string; name: string; code: string }[]; canEdit: boolean; onPost: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const needle = q.trim().toLowerCase();
  const matched = needle ? guards.filter((g) => `${g.name} ${g.code}`.toLowerCase().includes(needle)) : guards;
  const shown = all || needle ? matched : matched.slice(0, 8);
  return (
    <Panel tone="sky" title={`Guards without a post · ${guards.length}`} icon={Users}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <p className="flex-1 text-sm text-muted-foreground">Free for cover shifts, or post them to a site.</p>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Find a guard"
          aria-label="Find a guard"
          className="h-9 w-56 rounded-full bg-muted/70 px-4 text-sm ring-1 ring-border/60 outline-none focus:ring-2 focus:ring-primary/30"
        />
      </div>
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {shown.map((g) => (
          <li key={g.id} className="flex items-center gap-2.5 rounded-xl border border-app-line-soft bg-card px-3 py-2">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-sky-100 text-[11px] font-bold text-sky-700">
              {g.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("")}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{g.name}</span>
              <span className="block font-mono text-[11px] text-muted-foreground">{g.code}</span>
            </span>
            {canEdit && (
              <Button size="sm" variant="outline" onClick={() => onPost(g.id)}>
                Post
              </Button>
            )}
          </li>
        ))}
      </ul>
      {matched.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">Nobody matches “{q.trim()}”.</p>}
      {!needle && matched.length > 8 && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-3 w-full rounded-xl border border-dashed border-sky-300 py-2 text-sm font-medium text-sky-700 hover:bg-sky-50">
          {all ? "Show fewer" : `Show all ${matched.length}`}
        </button>
      )}
    </Panel>
  );
}
