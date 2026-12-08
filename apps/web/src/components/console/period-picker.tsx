"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";

import { periodMarks, type MarkScope, type MarkSource } from "@/app/console/period-marks";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { currentAt, periodTitle, type Period } from "@/lib/period";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");

/** The grid the popover shows: a month of days, a year of months, or twelve years. */
type Level = "days" | "months" | "years";
const LEVEL_OF: Record<Period, Level> = { day: "days", month: "months", year: "years" };
const RANK: Record<Level, number> = { days: 0, months: 1, years: 2 };

/** The twelve-year page that holds `year`, ending on this year or a multiple of twelve before it. */
const yearsEnd = (year: number, thisYear: number) => (year > thisYear ? year : thisYear - 12 * Math.floor((thisYear - year) / 12));

/** Where a grid opens for the period's `at`: "2026-12" for days, "2026" for months, the last year of the page for years. */
function viewFor(level: Level, at: string, today: string): string {
  if (level === "days") return at.length >= 7 ? at.slice(0, 7) : `${at.slice(0, 4)}-${today.slice(5, 7)}`;
  if (level === "months") return at.slice(0, 4);
  return String(yearsEnd(Number(at.slice(0, 4)), Number(today.slice(0, 4))));
}

function stepView(level: Level, view: string, by: number): string {
  if (level === "days") {
    const [y, m] = view.split("-").map(Number) as [number, number];
    const d = new Date(Date.UTC(y, m - 1 + by, 1));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
  }
  return String(Number(view) + by * (level === "years" ? 12 : 1));
}

type Cell = { key: string; label: string; blank?: boolean };

function cellsFor(level: Level, view: string): Cell[] {
  if (level === "days") {
    const [y, m] = view.split("-").map(Number) as [number, number];
    const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return [
      ...Array.from({ length: lead }, (_, i) => ({ key: `blank-${i}`, label: "", blank: true })),
      ...Array.from({ length: days }, (_, i) => ({ key: `${view}-${pad(i + 1)}`, label: String(i + 1) })),
    ];
  }
  if (level === "months") return MONTHS.map((label, i) => ({ key: `${view}-${pad(i + 1)}`, label }));
  return Array.from({ length: 12 }, (_, i) => {
    const y = String(Number(view) - 11 + i);
    return { key: y, label: y };
  });
}

function headerFor(level: Level, view: string): string {
  if (level === "days") return `${MONTHS_LONG[Number(view.slice(5, 7)) - 1]} ${view.slice(0, 4)}`;
  if (level === "months") return view;
  return `${Number(view) - 11} – ${view}`;
}

const UNIT: Record<Level, [string, string]> = { days: ["day", "days"], months: ["month", "months"], years: ["year", "years"] };

/**
 * The period's calendar: the button shows the day, month or year in view, and opens
 * a grid of the same kind. With `marks`, every cell where duty was done is filled
 * green (fetched as the grid moves); cells with none stay plain. The title of a grid
 * steps up a level (days → months → years) to jump far back quickly.
 */
export function PeriodPicker({
  period,
  at,
  today,
  marks,
  pending,
  onPick,
  className,
}: {
  period: Period;
  at: string;
  today: string;
  marks?: MarkSource;
  pending?: boolean;
  onPick: (at: string) => void;
  className?: string;
}) {
  const own = LEVEL_OF[period];
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState<Level>(own);
  const [view, setView] = useState(() => viewFor(own, at, today));
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [loading, setLoading] = useState(false);
  const cache = useRef(new Map<string, Record<string, number>>());
  const sourceKey = marks ? JSON.stringify(marks) : "";

  // Each opening starts on the period in view, with fresh counts (today's may have grown).
  function toggle(next: boolean) {
    if (next) {
      setLevel(own);
      setView(viewFor(own, at, today));
      cache.current.clear();
    }
    setOpen(next);
  }

  useEffect(() => {
    if (!open || !marks) return;
    const key = `${sourceKey}|${level}|${view}`;
    const hit = cache.current.get(key);
    if (hit) {
      setCounts(hit);
      setLoading(false);
      return;
    }
    let live = true;
    setCounts(null);
    setLoading(true);
    periodMarks(marks, level as MarkScope, view)
      .then((r) => {
        cache.current.set(key, r);
        if (live) setCounts(r);
      })
      .catch(() => live && setCounts({}))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // `marks` is compared by its JSON, so a new object with the same filters does not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, level, view, sourceKey]);

  const nowKey = (l: Level) => (l === "days" ? today : l === "months" ? today.slice(0, 7) : today.slice(0, 4));
  const future = (l: Level, key: string) => key > nowKey(l);
  const cells = cellsFor(level, view);
  const nextView = stepView(level, view, 1);
  const nextIsFuture = level === "days" ? nextView > today.slice(0, 7) : level === "months" ? Number(nextView) > Number(today.slice(0, 4)) : Number(nextView) - 11 > Number(today.slice(0, 4));
  const marked = counts ? Object.keys(counts).filter((k) => cells.some((c) => c.key === k)).length : 0;
  const current = currentAt(period, today);

  function pick(cell: Cell) {
    if (RANK[level] > RANK[own]) {
      // Above the period's own grid: open the next grid down on this cell.
      const down: Level = level === "years" ? "months" : "days";
      setLevel(down);
      setView(cell.key);
      return;
    }
    setOpen(false);
    if (cell.key !== at) onPick(cell.key);
  }

  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "press flex h-9 min-w-0 items-center justify-center gap-2 rounded-full bg-card px-4 text-sm font-semibold ring-1 ring-border transition-colors hover:bg-muted data-[state=open]:bg-muted data-[state=open]:ring-[#009164]/50",
            className,
          )}
        >
          {pending ? <Loader2 className="size-4 shrink-0 animate-spin text-emerald-700" /> : <CalendarDays className="size-4 shrink-0 text-emerald-700" />}
          <span className="truncate">{periodTitle(period, at, today)}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[19rem] p-3">
        <div className="mb-2 flex items-center justify-between gap-1">
          <button
            type="button"
            onClick={() => setView(stepView(level, view, -1))}
            aria-label="Earlier"
            className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            type="button"
            disabled={level === "years"}
            onClick={() => {
              const up: Level = level === "days" ? "months" : "years";
              setView(up === "months" ? view.slice(0, 4) : String(yearsEnd(Number(view.slice(0, 4)), Number(today.slice(0, 4)))));
              setLevel(up);
            }}
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm font-semibold hover:bg-muted disabled:pointer-events-none"
          >
            {headerFor(level, view)}
            {loading && <Loader2 className="size-3.5 animate-spin text-emerald-700" />}
          </button>
          <button
            type="button"
            onClick={() => setView(nextView)}
            disabled={nextIsFuture}
            aria-label="Later"
            className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>

        {level === "days" && (
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-muted-foreground">
            {WEEKDAYS.map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>
        )}
        <div className={cn("mt-1 grid gap-1", level === "days" ? "grid-cols-7" : "grid-cols-3")}>
          {cells.map((cell) => {
            if (cell.blank) return <div key={cell.key} className="h-9" />;
            const n = counts?.[cell.key] ?? 0;
            const selected = level === own && cell.key === at;
            // A grid above the period's own: ring the cell that holds the period in view.
            const holds = level !== own && at.startsWith(cell.key);
            const isNow = cell.key === nowKey(level);
            const off = future(level, cell.key);
            return (
              <button
                key={cell.key}
                type="button"
                disabled={off}
                onClick={() => pick(cell)}
                aria-pressed={selected}
                aria-current={isNow ? "date" : undefined}
                title={marks && counts ? (n ? `${n} shift${n === 1 ? "" : "s"}` : "No duty") : undefined}
                className={cn(
                  "relative grid place-items-center rounded-lg text-sm tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#009164]/50 disabled:pointer-events-none disabled:opacity-30",
                  level === "days" ? "h-9" : "h-11",
                  selected
                    ? "bg-[#009164] font-semibold text-white shadow-[0_2px_0_#006b4a]"
                    : n > 0
                      ? "bg-emerald-100 font-semibold text-emerald-900 hover:bg-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-100 dark:hover:bg-emerald-500/30"
                      : "text-foreground/80 hover:bg-muted",
                  !selected && (isNow || holds) && "ring-1 ring-[#009164]/60",
                  !counts && marks && loading && !selected && "animate-pulse",
                )}
              >
                {cell.label}
                {/* Unit read aloud, since colour alone carries the count. */}
                {marks && counts && <span className="sr-only">{n ? `, ${n} ${n === 1 ? "shift" : "shifts"}` : ", no duty"}</span>}
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2.5 text-xs">
          {marks ? (
            <p className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
              <span className="size-3 shrink-0 rounded-[4px] bg-emerald-100 ring-1 ring-emerald-300 dark:bg-emerald-500/20 dark:ring-emerald-500/40" />
              <span className="truncate">
                {counts ? `Duty on ${marked} ${UNIT[level][marked === 1 ? 0 : 1]}` : "Duty done"}
              </span>
            </p>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              if (at !== current) onPick(current);
            }}
            className="shrink-0 rounded-md px-1.5 py-1 font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
          >
            {period === "day" ? "Today" : period === "month" ? "This month" : "This year"}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
