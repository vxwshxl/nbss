"use client";

import { MapPin, Phone } from "lucide-react";

import { DpImg, DpZoom } from "@/components/dp";
import { initials } from "@/lib/ui/initials";
import { cn } from "@/lib/utils";

export type PersonBannerData = {
  id: string;
  name: string;
  code: string;
  role: string;
  phone: string | null;
  site: string | null;
  onDuty: boolean;
};

export function PersonBanner({
  person,
  stats,
  children,
}: {
  person: PersonBannerData;
  stats?: { present: number; late: number; absent: number; hours: string; period: string };
  children?: React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-3xl border border-app-line shadow-e1">
      <div className="relative overflow-hidden bg-brand-gradient-strong px-5 pt-5 pb-4 text-white sm:px-6 sm:pt-6 sm:pb-5">
        <div aria-hidden className="pointer-events-none absolute -top-16 -right-10 size-48 rounded-full bg-white/10" />
        <div aria-hidden className="pointer-events-none absolute -bottom-20 left-1/3 size-40 rounded-full bg-white/5" />
        <div className="relative flex flex-wrap items-center gap-4">
          <DpZoom id={person.id} name={person.name} className="shrink-0">
            <span className="relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white/20 text-xl font-bold ring-2 ring-white/40 sm:size-18">
              {initials(person.name)}
              <DpImg id={person.id} className="rounded-2xl" />
            </span>
          </DpZoom>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-2xl font-bold sm:text-3xl">{person.name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-white/85">
              <span className="font-mono font-semibold">{person.code}</span>
              <span aria-hidden className="text-white/40">|</span>
              <span>{person.role}</span>
              {person.site && (
                <>
                  <span aria-hidden className="text-white/40">|</span>
                  <span className="flex items-center gap-1">
                    <MapPin className="size-3.5" />
                    {person.site}
                  </span>
                </>
              )}
            </div>
            {person.phone && (
              <a
                href={`tel:${person.phone.replace(/[^\d+]/g, "")}`}
                className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-medium text-white/90 backdrop-blur transition hover:bg-white/25"
              >
                <Phone className="size-3" />
                {person.phone}
              </a>
            )}
          </div>
          {person.onDuty && (
            <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/90 px-3 py-1.5 text-xs font-bold text-white shadow-sm">
              <span className="size-2 animate-pulse rounded-full bg-white" />
              On duty
            </span>
          )}
        </div>
      </div>
      {stats && (
        <div className="grid grid-cols-2 gap-px bg-app-line sm:grid-cols-4">
          <BannerStat label="Present" value={String(stats.present)} hint={`${stats.late} late`} tone="emerald" />
          <BannerStat label="Absent" value={String(stats.absent)} hint="No check-in" tone={stats.absent ? "rose" : "slate"} />
          <BannerStat label="Hours" value={stats.hours} hint={stats.period} tone="sky" />
          <BannerStat label="Attendance" value={stats.present + stats.absent > 0 ? `${Math.round((stats.present / (stats.present + stats.absent)) * 100)}%` : "-"} hint={`${stats.present + stats.absent} duties` } tone="violet" />
        </div>
      )}
      {children}
    </div>
  );
}

const TONES = {
  emerald: "text-emerald-700",
  rose: "text-rose-600",
  sky: "text-sky-700",
  violet: "text-violet-700",
  slate: "text-muted-foreground",
} as const;

function BannerStat({ label, value, hint, tone }: { label: string; value: string; hint: string; tone: keyof typeof TONES }) {
  return (
    <div className="bg-card px-4 py-3 sm:px-5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={cn("text-xl font-bold tabular-nums", TONES[tone])}>{value}</p>
      <p className="text-[11px] text-muted-foreground">{hint}</p>
    </div>
  );
}
