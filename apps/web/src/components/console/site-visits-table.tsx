"use client";

import { LogIn, LogOut, MapPin, Radio } from "lucide-react";

import { DataTable, type Column } from "@/components/ui/data-table";

export type SiteVisitRow = {
  id: number;
  guardName: string;
  guardCode: string;
  guardRole: string;
  siteName: string;
  enteredAt: string;
  exitedAt: string | null;
  enterLat: number | null;
  enterLng: number | null;
  exitLat: number | null;
  exitLng: number | null;
  pingsInside: number;
};

const IST = "Asia/Kolkata";

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: IST });
}
function day(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: IST });
}
function duration(enterIso: string, exitIso: string): string {
  const ms = new Date(exitIso).getTime() - new Date(enterIso).getTime();
  const min = Math.round(ms / 60_000);
  if (min < 1) return "<1m";
  const h = Math.floor(min / 60);
  return h ? `${h}h ${String(min % 60).padStart(2, "0")}m` : `${min}m`;
}

const ROLE_LABEL: Record<string, string> = {
  field_officer: "Field Officer",
  guard_reliever: "Guard Reliever",
};

export function SiteVisitsTable({ rows }: { rows: SiteVisitRow[] }) {
  const stillInside = rows.filter((r) => !r.exitedAt).length;

  const columns: Column<SiteVisitRow>[] = [
    {
      header: "Person",
      cell: (r) => (
        <span className="block">
          <span className="block font-medium">{r.guardName}</span>
          <span className="block text-xs text-muted-foreground">
            <span className="font-mono">{r.guardCode}</span>
            {" · "}
            {ROLE_LABEL[r.guardRole] ?? r.guardRole}
          </span>
        </span>
      ),
      sortValue: (r) => r.guardName,
      searchValue: (r) => `${r.guardName} ${r.guardCode} ${ROLE_LABEL[r.guardRole] ?? r.guardRole} ${r.siteName} ${day(r.enteredAt)} ${clock(r.enteredAt)} ${r.exitedAt ? clock(r.exitedAt) : "Still inside"} ${r.exitedAt ? duration(r.enteredAt, r.exitedAt) : ""} ${r.pingsInside}`,
      printCell: (r) => `${r.guardName} (${r.guardCode})`,
    },
    {
      header: "Site",
      cell: (r) => (
        <span className="flex items-center gap-1.5">
          <MapPin className="size-3.5 text-sky-600" />
          {r.siteName}
        </span>
      ),
      sortValue: (r) => r.siteName,
    },
    {
      header: "Date",
      cell: (r) => <span className="tabular-nums">{day(r.enteredAt)}</span>,
      sortValue: (r) => r.enteredAt,
    },
    {
      header: "Entered",
      cell: (r) => (
        <span className="flex items-center gap-1.5 tabular-nums">
          <LogIn className="size-3.5 text-emerald-600" />
          {clock(r.enteredAt)}
        </span>
      ),
      sortValue: (r) => r.enteredAt,
      printCell: (r) => clock(r.enteredAt),
    },
    {
      header: "Exited",
      cell: (r) =>
        r.exitedAt ? (
          <span className="flex items-center gap-1.5 tabular-nums">
            <LogOut className="size-3.5 text-slate-500" />
            {clock(r.exitedAt)}
          </span>
        ) : (
          <span className="flex items-center gap-1.5 text-emerald-700">
            <Radio className="size-3.5" />
            Still inside
          </span>
        ),
      sortValue: (r) => r.exitedAt ?? "9999",
      printCell: (r) => (r.exitedAt ? clock(r.exitedAt) : "Still inside"),
    },
    {
      header: "Duration",
      cell: (r) => (
        <span className="tabular-nums">
          {r.exitedAt ? duration(r.enteredAt, r.exitedAt) : "-"}
        </span>
      ),
      sortValue: (r) => (r.exitedAt ? new Date(r.exitedAt).getTime() - new Date(r.enteredAt).getTime() : 0),
    },
    {
      header: "Pings",
      cell: (r) => <span className="tabular-nums">{r.pingsInside}</span>,
      sortValue: (r) => r.pingsInside,
    },
  ];

  return (
    <div className="space-y-4">
      {stillInside > 0 && (
        <p className="text-sm text-emerald-700">
          {stillInside} person{stillInside > 1 ? "s" : ""} currently inside a site
        </p>
      )}

      <DataTable
        title={`${rows.length} site visit${rows.length === 1 ? "" : "s"}`}
        columns={columns}
        data={rows}
        getRowKey={(r) => String(r.id)}
        printTitle="Site Visits"
        previewTitle={(r) => `${r.guardName} at ${r.siteName}`}
        searchPlaceholder="Search anything…"
        emptyMessage="No site visits recorded yet. Visits appear automatically when field staff enter a site's geofence."
        initialPageSize={25}
      />
    </div>
  );
}
