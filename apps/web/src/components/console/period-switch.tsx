"use client";

import { useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type LucideIcon } from "lucide-react";

import type { MarkSource } from "@/app/console/period-marks";
import { PeriodPicker } from "@/components/console/period-picker";
import { convertAt, type Period } from "@/lib/period";
import { cn } from "@/lib/utils";

const PERIODS: { key: Period; label: string }[] = [
  { key: "day", label: "Daily" },
  { key: "month", label: "Monthly" },
  { key: "year", label: "Yearly" },
];

/**
 * Daily, Monthly or Yearly, then a calendar to pick the day, month or year: the one period control every log in
 * the console uses, on the page title's line (`inHeader`). It writes `?period=…&at=…` and keeps the page's other parameters.
 * `children` sits at the end of the bar (a site filter, say).
 */
export function PeriodSwitch({
  period,
  at,
  today,
  children,
  className,
  inHeader = false,
  marks,
}: {
  period: Period;
  at: string;
  today: string;
  children?: React.ReactNode;
  className?: string;
  /** Drawn on the page title's line (PageHeader's action): no card of its own. */
  inHeader?: boolean;
  /** Colour the calendar's days, months or years that had duty. */
  marks?: MarkSource;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const go = (p: Period, a: string) => {
    const q = new URLSearchParams(params.toString());
    q.set("period", p);
    q.set("at", a);
    start(() => router.push(`${pathname}?${q.toString()}`, { scroll: false }));
  };

  return (
    <div
      className={cn(
        "flex flex-col gap-3 md:flex-row md:items-center",
        inHeader ? "" : "rounded-2xl border border-app-line bg-card p-2.5 shadow-e1",
        className,
      )}
    >
      <div role="radiogroup" aria-label="Period" className="grid grid-cols-3 rounded-full bg-muted/70 p-1 ring-1 ring-border/60 md:inline-grid">
        {PERIODS.map((p) => (
          <button
            key={p.key}
            type="button"
            role="radio"
            aria-checked={period === p.key}
            onClick={() => period !== p.key && go(p.key, convertAt(p.key, at, today))}
            className={cn(
              "press rounded-full px-2 py-1.5 text-sm font-semibold transition-colors sm:px-4",
              period === p.key ? "bg-[#009164] text-white shadow-[0_2px_0_#006b4a]" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {p.label}
          </button>
        ))}
      </div>

      <PeriodPicker
        period={period}
        at={at}
        today={today}
        marks={marks}
        pending={pending}
        onPick={(a) => go(period, a)}
        className="flex-1 md:min-w-64 md:flex-none"
      />

      {children ? <div className="flex flex-wrap items-center gap-2 md:ml-auto">{children}</div> : null}
    </div>
  );
}

/** A count for the period, in the strip under the switch. */
export function PeriodCount({ icon: Icon, label, value, tone }: { icon: LucideIcon; label: string; value: number; tone: string }) {
  return (
    <div className="rounded-2xl border border-app-line bg-card p-3.5 shadow-e1">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5" /> {label}
      </p>
      <p className={cn("mt-1 text-2xl font-semibold tabular-nums", tone)}>{value.toLocaleString("en-IN")}</p>
    </div>
  );
}
