import type { ScreenTimeLockedHours, ScreenTimeRule } from "@t3tools/contracts/screenTime";

export type ScreenTimeLockReason = "hours" | "limit";

export interface ScreenTimeRuleState {
  readonly usedMs: number;
  /** Epoch ms until which the rule is open after getting past its lock; 0 when not open. */
  readonly openUntil: number;
}

export interface ScreenTimeLock {
  readonly rule: ScreenTimeRule;
  readonly reason: ScreenTimeLockReason;
}

const NO_STATE: ScreenTimeRuleState = { usedMs: 0, openUntil: 0 };

/** Local calendar day, so the daily limit starts over at local midnight. */
export function screenTimeDayKey(now: number): string {
  const date = new Date(now);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function clockMinutes(time: string): number {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

const ALL_DAYS: ReadonlyArray<number> = [0, 1, 2, 3, 4, 5, 6];

/**
 * Whether `now` falls in the locked hours on one of `days`. A range that ends before it starts
 * runs past midnight and belongs to the day it starts on.
 */
export function isInLockedHours(
  hours: ScreenTimeLockedHours,
  now: number,
  days: ReadonlyArray<number> = ALL_DAYS,
): boolean {
  const start = clockMinutes(hours.start);
  const end = clockMinutes(hours.end);
  if (start === end) return false;
  const date = new Date(now);
  const today = date.getDay();
  const yesterday = (today + 6) % 7;
  const current = date.getHours() * 60 + date.getMinutes();
  if (start < end) return current >= start && current < end && days.includes(today);
  if (current >= start) return days.includes(today);
  return current < end && days.includes(yesterday);
}

/** When the locked hours around `now` end, as epoch ms. */
export function lockedHoursEnd(hours: ScreenTimeLockedHours, now: number): number {
  const date = new Date(now);
  const end = clockMinutes(hours.end);
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, end).getTime();
  return target > now ? target : target + 24 * 60 * 60_000;
}

/** Length of a range of hours in minutes, wrapping past midnight. */
export function lockedHoursLength(hours: ScreenTimeLockedHours): number {
  return (clockMinutes(hours.end) - clockMinutes(hours.start) + 24 * 60) % (24 * 60);
}

export function clockTimeMinutes(time: string): number {
  return clockMinutes(time);
}

export function ruleCoversProject(rule: ScreenTimeRule, projectKey: string | null): boolean {
  if (!rule.enabled) return false;
  if (rule.scope === "app") return true;
  return projectKey !== null && rule.projects.some((project) => project.keys.includes(projectKey));
}

export function ruleLockReason(
  rule: ScreenTimeRule,
  state: ScreenTimeRuleState | undefined,
  now: number,
): ScreenTimeLockReason | null {
  const { usedMs, openUntil } = state ?? NO_STATE;
  if (openUntil > now) return null;
  const { when } = rule;
  if (when.kind === "hours") return isInLockedHours(when, now, rule.days) ? "hours" : null;
  if (!rule.days.includes(new Date(now).getDay())) return null;
  return usedMs >= when.minutes * 60_000 ? "limit" : null;
}

const STRICTNESS = { block: 0, phrase: 1, wait: 2 } as const;

/** The lock to show, strictest first, so a full block is never hidden behind a wait. */
export function findScreenTimeLock(
  rules: ReadonlyArray<ScreenTimeRule>,
  projectKey: string | null,
  states: Readonly<Record<string, ScreenTimeRuleState>>,
  now: number,
  options: { readonly appOnly?: boolean } = {},
): ScreenTimeLock | null {
  let found: ScreenTimeLock | null = null;
  for (const rule of rules) {
    if (options.appOnly && rule.scope !== "app") continue;
    if (!ruleCoversProject(rule, projectKey)) continue;
    const reason = ruleLockReason(rule, states[rule.id], now);
    if (reason === null) continue;
    if (found === null || STRICTNESS[rule.lockStyle] < STRICTNESS[found.rule.lockStyle]) {
      found = { rule, reason };
    }
  }
  return found;
}

/** Case, spacing and curly quotes don't count against what was typed. */
export function phraseMatches(typed: string, phrase: string): boolean {
  const normalize = (text: string) =>
    text
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  return normalize(typed) === normalize(phrase) && normalize(phrase).length > 0;
}

/** The limit's name, or what it covers when it has none. */
export function screenTimeRuleLabel(rule: ScreenTimeRule, appLabel: string): string {
  const name = rule.name.trim();
  if (name) return name;
  if (rule.scope === "app") return appLabel;
  return rule.projects.map((project) => project.label).join(", ");
}
