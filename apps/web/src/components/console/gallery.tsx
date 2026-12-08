"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Bell,
  Building2,
  Check,
  ChevronDown,
  Copy,
  LogOut,
  MapPin,
  Settings,
  ShieldCheck,
  Siren,
  Trash2,
  User,
  Users,
} from "lucide-react";

import { BrandLockup } from "@/components/brand";
import { PageHeader } from "@/components/console/page-header";
import { PeriodBar } from "@/components/console/period-bar";
import { PeriodSwitch } from "@/components/console/period-switch";
import { StatCard } from "@/components/console/stat-card";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable, type Column } from "@/components/ui/data-table";
import { DatePicker } from "@/components/ui/date-picker";
import { DateTimePicker } from "@/components/ui/date-time-picker";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Dropdown } from "@/components/ui/dropdown";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { HoldButton } from "@/components/ui/hold-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/ui/panel";
import { PasswordInput } from "@/components/ui/password-input";
import { PhoneInput } from "@/components/ui/phone-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusPill } from "@/components/ui/status-pill";
import { Swap } from "@/components/ui/swap";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { TimePicker } from "@/components/ui/time-picker";
import { Hint } from "@/components/ui/tooltip";
import type { Period } from "@/lib/period";
import { TONES, type Tone } from "@/lib/ui/tones";
import { cn } from "@/lib/utils";

const SECTIONS = [
  ["colour", "Colour"],
  ["type", "Type"],
  ["buttons", "Buttons"],
  ["status", "Badges and status"],
  ["fields", "Fields"],
  ["pickers", "Dates and periods"],
  ["controls", "Controls"],
  ["menus", "Menus"],
  ["popups", "Dialogs and popups"],
  ["surfaces", "Surfaces"],
  ["data", "Tables"],
] as const;

const SWATCHES = [
  ["bg-primary", "primary", "#009164 · main actions, selected"],
  ["bg-ink", "ink", "Text, dark fills"],
  ["bg-foreground", "foreground", "Body text"],
  ["bg-muted-foreground", "muted-foreground", "Secondary text"],
  ["bg-background", "background", "Cards, fields"],
  ["bg-elevated", "elevated", "Popovers, sidebar"],
  ["bg-muted", "muted", "Hover, wells"],
  ["bg-border", "border", "Hairlines, field edges"],
  ["bg-success", "success", "Good, settled"],
  ["bg-warning", "warning", "Pending, needs review"],
  ["bg-danger", "danger", "Bad, SOS"],
  ["bg-destructive", "destructive", "Delete, remove"],
] as const;

const TYPE = [
  ["font-display text-4xl font-semibold tracking-tight", "Display", "National Bodo Security Service"],
  ["font-display text-3xl font-semibold tracking-tight", "Page title", "Route history"],
  ["text-xl font-semibold", "Section", "Shift management"],
  ["text-base", "Body", "Every shift's path, from check-in to check-out."],
  ["text-sm text-muted-foreground", "Secondary", "AieAfa Hospital, Kokrajhar · 8 Dec, 2:01 pm"],
  ["text-xs text-muted-foreground", "Meta", "Updated 4 min ago"],
  ["text-2xl font-semibold tabular-nums", "Figure", "1,284"],
] as const;

const STATUSES = [
  "on_duty", "checked_out", "pending_review", "auto_closed", "no_show",
  "present", "absent", "late", "leave", "excused",
  "open", "assigned", "replaced",
  "acknowledged", "resolved", "false_alarm",
  "paid", "partial", "unpaid", "overpaid",
  "new", "reviewing", "quoted", "converted", "declined",
];

const SITES = [
  { value: "aieafa", label: "AieAfa Hospital, Kokrajhar" },
  { value: "adani", label: "Adani Guest House Kokrajhar" },
  { value: "heritage", label: "Heritage Height Appartment" },
  { value: "gurukul", label: "Gurukul National School, Basugaon" },
  { value: "kia", label: "KIA Service" },
];

type Row = { name: string; code: string; site: string; inAt: string; hours: number; status: string };
const ROWS: Row[] = [
  { name: "Fungkha Narzary", code: "NB-0142", site: "AieAfa Hospital", inAt: "2:01 pm", hours: 7.5, status: "on_duty" },
  { name: "Romon Hembrom", code: "NB-0088", site: "C.B Jewellery", inAt: "8:12 am", hours: 9, status: "checked_out" },
  { name: "Gautom Brahma", code: "NB-0213", site: "The Reality Public School", inAt: "7:06 am", hours: 8.25, status: "pending_review" },
  { name: "Sayan Jyoti Roy", code: "NB-0031", site: "Adani Guest House", inAt: "6:58 am", hours: 12, status: "checked_out" },
  { name: "Phakhan Narzary", code: "NB-0177", site: "Heritage Height", inAt: "2:34 pm", hours: 4, status: "on_duty" },
  { name: "Mijing Brahma", code: "NB-0190", site: "Gurukul National School", inAt: "—", hours: 0, status: "no_show" },
  { name: "Samir Barman", code: "NB-0065", site: "KIA Service", inAt: "10:41 am", hours: 6, status: "auto_closed" },
];
const COLUMNS: Column<Row>[] = [
  {
    header: "Guard",
    cell: (r) => (
      <span className="flex items-center gap-2.5">
        <Avatar className="size-7">
          <AvatarFallback className="text-[11px]">{initials(r.name)}</AvatarFallback>
        </Avatar>
        <span>
          <span className="block font-medium">{r.name}</span>
          <span className="block text-xs text-muted-foreground">{r.code}</span>
        </span>
      </span>
    ),
    sortValue: (r) => r.name,
    searchValue: (r) => `${r.name} ${r.code}`,
  },
  { header: "Site", cell: (r) => r.site, sortValue: (r) => r.site, searchValue: (r) => r.site },
  { header: "Checked in", cell: (r) => r.inAt },
  { header: "Hours", cell: (r) => <span className="tabular-nums">{r.hours}</span>, sortValue: (r) => r.hours, className: "text-right", headClassName: "text-right" },
  { header: "Status", cell: (r) => <StatusPill status={r.status} />, sortValue: (r) => r.status },
];

const initials = (name: string) =>
  name
    .split(" ")
    .slice(0, 2)
    .map((w) => w[0])
    .join("");

/** Every piece of the console's UI on one page, live, for checking them side by side. */
export function Gallery({ period, at, today }: { period: Period; at: string; today: string }) {
  const [site, setSite] = useState("aieafa");
  const [dropdown, setDropdown] = useState("");
  const [date, setDate] = useState(today);
  const [time, setTime] = useState("08:00");
  const [when, setWhen] = useState("");
  const [range, setRange] = useState({ from: `${today.slice(0, 7)}-01`, to: today });
  const [live, setLive] = useState(true);
  const [alerts, setAlerts] = useState(false);
  const [busy, setBusy] = useState(false);

  const save = () => {
    setBusy(true);
    setTimeout(() => setBusy(false), 1400);
  };

  return (
    <div className="crm-ground min-h-dvh">
      <header className="sticky top-0 z-30 border-b-2 border-border bg-elevated/90 backdrop-blur">
        <div className="mx-auto flex h-[84px] max-w-6xl items-center justify-between gap-6 px-4 sm:px-6">
          <Link href="/" aria-label="NBSS home">
            <BrandLockup size="xs" priority />
          </Link>
          {/* The main site's header button, so the two headers read as one. */}
          <Link
            href="/console"
            className="inline-flex h-10 items-center rounded-full bg-ink px-5 text-sm font-medium text-ink-fg transition-[opacity,scale] duration-200 ease-quick hover:scale-[1.03] active:scale-[0.98]"
          >
            Open the console
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-28 pt-12 sm:px-6">
        <div className="max-w-2xl">
          <h1 className="font-display text-4xl font-semibold tracking-tight">Components</h1>
          <p className="mt-3 text-muted-foreground">
            Every piece of the NBSS console, live: the same buttons, fields, pickers, menus and cards the console pages are built from. Click anything.
          </p>
          <nav aria-label="Sections" className="mt-6 flex flex-wrap gap-2">
            {SECTIONS.map(([id, label]) => (
              <a key={id} href={`#${id}`} className="press rounded-full bg-card px-3 py-1.5 text-sm font-medium text-muted-foreground ring-1 ring-border hover:bg-muted hover:text-foreground">
                {label}
              </a>
            ))}
          </nav>
        </div>

        <Section id="colour" title="Colour" note="One green for action and selection, ink for text, and status colours only where they mean something.">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {SWATCHES.map(([cls, name, use]) => (
              <div key={name} className="overflow-hidden rounded-2xl border border-app-line bg-card shadow-e1">
                <div className={cn("h-16 border-b border-app-line", cls)} />
                <div className="px-3 py-2.5">
                  <p className="text-sm font-medium">--{name}</p>
                  <p className="text-xs text-muted-foreground">{use}</p>
                </div>
              </div>
            ))}
          </div>
          <Row label="Tones">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(TONES) as Tone[]).map((t) => (
                <span key={t} className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium", TONES[t].chip)}>
                  <span className="size-2 rounded-full" style={{ background: TONES[t].hex }} />
                  {t}
                </span>
              ))}
            </div>
          </Row>
        </Section>

        <Section id="type" title="Type" note="Geist throughout. Hierarchy comes from size, weight and colour; figures are tabular.">
          <Surface className="divide-y divide-app-line">
            {TYPE.map(([cls, name, sample]) => (
              <div key={name} className="flex items-baseline gap-6 px-5 py-4">
                <span className="w-24 shrink-0 text-xs text-muted-foreground">{name}</span>
                <span className={cn("min-w-0 truncate", cls)}>{sample}</span>
              </div>
            ))}
          </Surface>
        </Section>

        <Section id="buttons" title="Buttons" note="Solid buttons sit on a darker ledge and sink onto it when pressed.">
          <Surface className="p-5">
            <Row label="Variants">
              <Button>Save shift</Button>
              <Button variant="outline">Export</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="destructive">
                <Trash2 /> Delete
              </Button>
              <Button variant="link">View route</Button>
            </Row>
            <Row label="Sizes">
              <Button size="xs">Extra small</Button>
              <Button size="sm">Small</Button>
              <Button>Default</Button>
              <Button size="lg">Large</Button>
            </Row>
            <Row label="Icon">
              <Button size="icon-xs" variant="outline" aria-label="Copy">
                <Copy />
              </Button>
              <Button size="icon-sm" variant="outline" aria-label="Settings">
                <Settings />
              </Button>
              <Button size="icon" variant="outline" aria-label="Notifications">
                <Bell />
              </Button>
              <Button size="icon-lg" aria-label="Approve">
                <Check />
              </Button>
            </Row>
            <Row label="States">
              <Button disabled>Disabled</Button>
              <Button variant="outline" disabled>
                Disabled outline
              </Button>
              <Button onClick={save} disabled={busy} className="min-w-28">
                <Swap pending={busy} idle="Save changes" busy="Saving…" />
              </Button>
            </Row>
            <Row label="Hold">
              <HoldButton onHold={() => toast.success("Held: guard removed from the roster")} className="h-9 rounded-lg bg-destructive px-4 text-sm font-semibold text-white">
                Hold to remove
              </HoldButton>
            </Row>
          </Surface>
        </Section>

        <Section id="status" title="Badges and status" note="One word, one colour, everywhere: green is settled, amber waits on someone, rose is wrong.">
          <Surface className="p-5">
            <Row label="Status pills">
              {STATUSES.map((s) => (
                <StatusPill key={s} status={s} />
              ))}
            </Row>
            <Row label="Badges">
              <Badge>Live</Badge>
              <Badge variant="secondary">Supervisor</Badge>
              <Badge variant="outline">Guard 66</Badge>
              <Badge variant="destructive">Outside fence</Badge>
              <Badge variant="ghost">Draft</Badge>
            </Row>
            <Row label="Avatars">
              {["Fungkha Narzary", "Romon Hembrom", "Gautom Brahma", "Sayan Jyoti Roy"].map((n) => (
                <Avatar key={n}>
                  <AvatarFallback>{initials(n)}</AvatarFallback>
                </Avatar>
              ))}
            </Row>
          </Surface>
        </Section>

        <Section id="fields" title="Fields" note="Nothing native: every field, list and picker is the console's own.">
          <Surface className="grid gap-5 p-5 sm:grid-cols-2">
            <Field label="Full name" htmlFor="g-name">
              <Input id="g-name" placeholder="Fungkha Narzary" />
            </Field>
            <Field label="Employee code" htmlFor="g-code">
              <Input id="g-code" defaultValue="NB-0142" aria-invalid />
            </Field>
            <Field label="Mobile number" htmlFor="g-phone">
              <PhoneInput id="g-phone" defaultValue="+91 98640 00000" />
            </Field>
            <Field label="Password" htmlFor="g-pass">
              <PasswordInput id="g-pass" defaultValue="nbss-kokrajhar" />
            </Field>
            <Field label="Handover note" htmlFor="g-note" className="sm:col-span-2">
              <Textarea id="g-note" placeholder="Gate 2 light is out; told the site manager." />
            </Field>
            <FileDropzone name="gallery-proof" label="ID proof" hint="Aadhaar or voter ID, as a photo or PDF" className="sm:col-span-2" />
            <Field label="Disabled" htmlFor="g-off">
              <Input id="g-off" disabled defaultValue="Read only" />
            </Field>
          </Surface>
        </Section>

        <Section id="pickers" title="Dates and periods" note="The period bar heads every log. Its calendar colours the days that had duty on Route history.">
          <Surface className="p-5">
            <Row label="Period switch">
              <PeriodSwitch period={period} at={at} today={today} inHeader />
            </Row>
            <Row label="Date range">
              <div className="w-full">
                <PeriodBar from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
              </div>
            </Row>
            <Row label="Date">
              <DatePicker value={date} onChange={setDate} max={today} className="h-9 w-52" />
            </Row>
            <Row label="Time">
              <TimePicker value={time} onChange={setTime} className="h-9 w-40" />
            </Row>
            <Row label="Date and time">
              <DateTimePicker value={when} onChange={setWhen} />
            </Row>
          </Surface>
        </Section>

        <Section id="controls" title="Controls">
          <Surface className="p-5">
            <Row label="Switch">
              <label className="flex items-center gap-2.5 text-sm">
                <Switch checked={live} onCheckedChange={setLive} /> Live mode
              </label>
              <label className="flex items-center gap-2.5 text-sm">
                <Switch checked={alerts} onCheckedChange={setAlerts} /> SOS sound
              </label>
            </Row>
            <Row label="Tabs">
              <Tabs defaultValue="guards" className="w-full max-w-md">
                <TabsList>
                  <TabsTrigger value="guards">Guards</TabsTrigger>
                  <TabsTrigger value="supervisors">Supervisors</TabsTrigger>
                  <TabsTrigger value="housekeepers">Housekeepers</TabsTrigger>
                </TabsList>
                <TabsContent value="guards" className="pt-3 text-sm text-muted-foreground">
                  66 guards on the roster.
                </TabsContent>
                <TabsContent value="supervisors" className="pt-3 text-sm text-muted-foreground">
                  2 supervisors.
                </TabsContent>
                <TabsContent value="housekeepers" className="pt-3 text-sm text-muted-foreground">
                  2 housekeepers.
                </TabsContent>
              </Tabs>
            </Row>
            <Row label="Line tabs">
              <Tabs defaultValue="day" className="w-full max-w-md">
                <TabsList variant="line">
                  <TabsTrigger value="day">Day</TabsTrigger>
                  <TabsTrigger value="night">Night</TabsTrigger>
                  <TabsTrigger value="all">All shifts</TabsTrigger>
                </TabsList>
              </Tabs>
            </Row>
          </Surface>
        </Section>

        <Section id="menus" title="Menus" note="Lists open with a search box once they are long enough to need one.">
          <Surface className="p-5">
            <Row label="Select">
              <Select value={site} onValueChange={setSite}>
                <SelectTrigger className="w-64">
                  <MapPin className="size-4 text-muted-foreground" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="start" searchable searchPlaceholder="Find a site">
                  {SITES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Row>
            <Row label="Dropdown">
              <Dropdown options={SITES} value={dropdown} onValueChange={setDropdown} placeholder="All sites" searchPlaceholder="Find a site" className="w-64" />
            </Row>
            <Row label="Action menu">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline">
                    Account <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-52">
                  <DropdownMenuLabel>Signed in as admin</DropdownMenuLabel>
                  <DropdownMenuItem>
                    <User /> Profile
                  </DropdownMenuItem>
                  <DropdownMenuItem>
                    <Settings /> Settings
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive">
                    <LogOut /> Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </Row>
          </Surface>
        </Section>

        <Section id="popups" title="Dialogs and popups" note="Anything that cannot be undone asks first; the worst of it asks for a hold, not a click.">
          <Surface className="p-5">
            <Row label="Dialog">
              <Dialog>
                <DialogTrigger asChild>
                  <Button variant="outline">Open dialog</Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Assign a reliever</DialogTitle>
                    <DialogDescription>Gautom Brahma is on leave today. Pick who covers The Reality Public School.</DialogDescription>
                  </DialogHeader>
                  <Dropdown options={SITES} placeholder="Choose a reliever" className="h-9" />
                  <DialogFooter>
                    <DialogClose asChild>
                      <Button variant="outline">Cancel</Button>
                    </DialogClose>
                    <DialogClose asChild>
                      <Button onClick={() => toast.success("Reliever assigned")}>Assign</Button>
                    </DialogClose>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
              <ConfirmDialog
                trigger={<Button variant="outline">Confirm</Button>}
                title="Approve this check-in?"
                description="It was made 240 m outside the fence."
                confirmLabel="Approve"
                successMessage="Check-in approved"
                onConfirm={() => new Promise((r) => setTimeout(r, 600))}
              />
              <ConfirmDialog
                trigger={<Button variant="destructive">Delete guard</Button>}
                title="Delete Samir Barman?"
                description="Their 214 attendance records go with them. This cannot be undone."
                confirmLabel="Delete"
                destructive
                hold
                successMessage="Guard deleted"
                onConfirm={() => new Promise((r) => setTimeout(r, 600))}
              />
            </Row>
            <Row label="Sheet">
              <Sheet>
                <SheetTrigger asChild>
                  <Button variant="outline">Open sheet</Button>
                </SheetTrigger>
                <SheetContent>
                  <SheetHeader>
                    <SheetTitle>Fungkha Narzary</SheetTitle>
                    <SheetDescription>NB-0142 · Guard · AieAfa Hospital</SheetDescription>
                  </SheetHeader>
                  <div className="space-y-3 px-4 text-sm">
                    <p className="flex items-center justify-between">
                      Today <StatusPill status="on_duty" />
                    </p>
                    <p className="flex items-center justify-between">
                      This month <span className="font-semibold tabular-nums">186 h</span>
                    </p>
                  </div>
                  <SheetFooter>
                    <Button>View route</Button>
                  </SheetFooter>
                </SheetContent>
              </Sheet>
            </Row>
            <Row label="Popover">
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline">Fence details</Button>
                </PopoverTrigger>
                <PopoverContent align="start">
                  <p className="text-sm font-semibold">AieAfa Hospital</p>
                  <p className="mt-1 text-xs text-muted-foreground">Fence of 150 m around the main gate. Shift 8:00 am to 8:00 pm.</p>
                </PopoverContent>
              </Popover>
            </Row>
            <Row label="Tooltip">
              <Hint label="Copy the employee code">
                <Button size="icon" variant="outline" aria-label="Copy">
                  <Copy />
                </Button>
              </Hint>
            </Row>
            <Row label="Toasts">
              <Button variant="outline" onClick={() => toast.success("Shift saved")}>
                Success
              </Button>
              <Button variant="outline" onClick={() => toast.error("Could not reach the server")}>
                Error
              </Button>
              <Button variant="outline" onClick={() => toast("Roster published for next week")}>
                Plain
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  toast.promise(new Promise((r) => setTimeout(r, 1500)), {
                    loading: "Sending the SOS to supervisors…",
                    success: "Two supervisors notified",
                    error: "Not sent",
                  })
                }
              >
                Promise
              </Button>
            </Row>
          </Surface>
        </Section>

        <Section id="surfaces" title="Surfaces">
          <PageHeader title="Page header" action={<Button>Add guard</Button>} />
          <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard label="On duty now" value="58" icon={ShieldCheck} hero hint="of 71 rostered" />
            <StatCard label="Sites" value="24" icon={Building2} tone="sky" hint="2 without cover" />
            <StatCard label="Guards" value="66" icon={Users} tone="violet" href="#surfaces" cta="See all" />
            <StatCard label="SOS today" value="1" icon={Siren} tone="rose" hint="Resolved" />
          </div>
          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <Panel tone="emerald" title="Panel" icon={ShieldCheck} action={<Button size="sm" variant="outline">Open</Button>}>
              <p className="text-sm text-muted-foreground">A section card with a tinted header strip. Every tone works.</p>
            </Panel>
            <Card>
              <CardHeader>
                <CardTitle>Card</CardTitle>
                <CardDescription>Header, content and footer.</CardDescription>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">The plain surface forms and summaries sit on.</CardContent>
              <CardFooter>
                <Button size="sm">Continue</Button>
              </CardFooter>
            </Card>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {(["sky", "violet", "amber", "rose", "teal", "slate"] as Tone[]).map((t) => (
              <Panel key={t} tone={t} title={t} bodyClassName="text-xs text-muted-foreground">
                Panel tone
              </Panel>
            ))}
          </div>
          <Row label="Loading">
            <div className="flex w-full max-w-md items-center gap-3">
              <Skeleton className="size-10 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          </Row>
        </Section>

        <Section id="data" title="Tables" note="Search, sort, page size and a print preview come with every table.">
          <DataTable columns={COLUMNS} data={ROWS} getRowKey={(r) => r.code} searchPlaceholder="Search guards or sites" title="Today's shifts" printTitle="Today's shifts" />
        </Section>
      </main>
    </div>
  );
}

function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-28 pt-16">
      <h2 className="text-xl font-semibold">{title}</h2>
      {note && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{note}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

function Surface({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("rounded-2xl border border-app-line bg-card shadow-e1", className)}>{children}</div>;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-t border-app-line py-5 first:border-t-0 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-6">
      <span className="w-28 shrink-0 text-xs text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

function Field({ label, htmlFor, className, children }: { label: string; htmlFor?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}
