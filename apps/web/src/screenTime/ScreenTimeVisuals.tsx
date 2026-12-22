import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "../lib/utils";
import { clockTimeMinutes } from "./screenTime.logic";

const DAY_MINUTES = 24 * 60;

function percent(minutes: number) {
  return `${(minutes / DAY_MINUTES) * 100}%`;
}

/** Shaded spans of a 24-hour day; a range past midnight draws as two. */
function rangeSegments(start: number, end: number): ReadonlyArray<[number, number]> {
  if (start === end) return [];
  return start < end
    ? [[start, end]]
    : [
        [start, DAY_MINUTES],
        [0, end],
      ];
}

/** A day from midnight to midnight with the blocked hours shaded and a marker at now. */
export function DayTimeline({
  start,
  end,
  nowMinutes,
  active,
  hourLabel,
  className,
}: {
  start: string;
  end: string;
  nowMinutes: number;
  active: boolean;
  hourLabel: (hour: number) => string;
  className?: string;
}) {
  const segments = rangeSegments(clockTimeMinutes(start), clockTimeMinutes(end));
  return (
    <div className={cn("w-full", className)}>
      <div className="relative h-8 overflow-hidden rounded-lg bg-muted/60">
        {[6, 12, 18].map((hour) => (
          <span
            key={hour}
            aria-hidden
            className="absolute inset-y-2 w-px bg-border/70"
            style={{ left: percent(hour * 60) }}
          />
        ))}
        {segments.map(([from, to]) => (
          <span
            key={from}
            aria-hidden
            className={cn(
              "absolute inset-y-0",
              active ? "bg-primary/80" : "bg-primary/45",
              from === 0 ? "rounded-e-md" : to === DAY_MINUTES ? "rounded-s-md" : "rounded-md",
            )}
            style={{ left: percent(from), width: percent(to - from) }}
          />
        ))}
        <span
          aria-hidden
          className="absolute -inset-y-px w-0.5 rounded-full bg-foreground ring-2 ring-background"
          style={{ left: `calc(${percent(nowMinutes)} - 1px)` }}
        />
      </div>
      <div className="relative mt-1 h-4 text-3xs text-muted-foreground tabular-nums">
        {[0, 6, 12, 18, 24].map((hour) => (
          <span
            key={hour}
            className={cn(
              "absolute",
              hour === 0 ? "start-0" : hour === 24 ? "end-0" : "-translate-x-1/2",
            )}
            style={hour === 0 || hour === 24 ? undefined : { left: percent(hour * 60) }}
          >
            {hourLabel(hour % 24)}
          </span>
        ))}
      </div>
    </div>
  );
}

export function UsageBar({ usedMs, limitMinutes }: { usedMs: number; limitMinutes: number }) {
  const progress = Math.min(1, usedMs / (limitMinutes * 60_000));
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted/70">
      <div
        className={cn("h-full rounded-full", progress >= 1 ? "bg-destructive/80" : "bg-primary")}
        style={{ width: `${progress * 100}%` }}
      />
    </div>
  );
}

/** A ring filled to `progress` (0 to 1), redrawn only when the caller re-renders. */
export function ProgressRing({
  progress,
  size = 132,
  tone = "primary",
  children,
}: {
  progress: number;
  size?: number;
  tone?: "primary" | "muted" | "destructive";
  children?: ReactNode;
}) {
  const stroke = 6;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(1, Math.max(0, progress));
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          className="stroke-muted"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped)}
          className={cn(
            tone === "primary" && "stroke-primary",
            tone === "muted" && "stroke-muted-foreground/60",
            tone === "destructive" && "stroke-destructive/80",
          )}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Seven round toggles, Monday first. */
export function DayPicker({
  days,
  onChange,
}: {
  days: ReadonlyArray<number>;
  onChange: (days: ReadonlyArray<number>) => void;
}) {
  const gt = useGT();
  const narrow = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });
  const long = new Intl.DateTimeFormat(undefined, { weekday: "long" });
  // 2023-01-01 was a Sunday, so day n of that week has weekday n.
  const dayDate = (day: number) => new Date(2023, 0, 1 + day);
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label={gt`Days`}>
      {WEEK_ORDER.map((day) => {
        const on = days.includes(day);
        return (
          <button
            key={day}
            type="button"
            aria-pressed={on}
            aria-label={long.format(dayDate(day))}
            onClick={() => {
              const next = on ? days.filter((entry) => entry !== day) : [...days, day];
              if (next.length > 0) onChange(next.toSorted((a, b) => a - b));
            }}
            className={cn(
              "grid size-8 place-items-center rounded-full text-xs font-medium transition-colors",
              on
                ? "bg-primary text-primary-foreground"
                : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {narrow.format(dayDate(day))}
          </button>
        );
      })}
    </div>
  );
}

/** A row of options drawn as cards, one selected. */
export function ChoiceCards<Value extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: Value;
  options: ReadonlyArray<{
    readonly value: Value;
    readonly icon: ReactNode;
    readonly title: string;
    readonly detail: string;
  }>;
  onChange: (value: Value) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-2 sm:grid-cols-3">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option.value)}
            className={cn(
              "flex flex-col items-start gap-1.5 rounded-xl border p-3 text-start transition-colors",
              selected
                ? "border-primary/70 bg-primary/10"
                : "border-border/60 bg-background/30 hover:border-border hover:bg-muted/40",
            )}
          >
            <span
              className={cn(
                "grid size-7 place-items-center rounded-lg [&_svg]:size-4",
                selected ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
              )}
            >
              {option.icon}
            </span>
            <span className="text-sm font-medium">{option.title}</span>
            <span className="text-xs text-muted-foreground">{option.detail}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Small pill buttons for picking one value from a short list. */
export function ChipChoice({
  value,
  choices,
  format,
  onChange,
  label,
}: {
  value: number;
  choices: ReadonlyArray<number>;
  format: (value: number) => string;
  onChange: (value: number) => void;
  label: string;
}) {
  const all = choices.includes(value) ? choices : [...choices, value].toSorted((a, b) => a - b);
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {all.map((choice) => {
        const selected = choice === value;
        return (
          <button
            key={choice}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(choice)}
            className={cn(
              "rounded-full px-3 py-1 text-xs font-medium tabular-nums transition-colors",
              selected
                ? "bg-primary text-primary-foreground"
                : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {format(choice)}
          </button>
        );
      })}
    </div>
  );
}
