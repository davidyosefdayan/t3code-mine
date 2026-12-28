import type { ScreenTimeRule } from "@t3tools/contracts/screenTime";
import { describe, expect, it } from "vite-plus/test";

import { findScreenTimeLock, isInLockedHours, phraseMatches } from "./screenTime.logic";

const at = (hours: number, minutes = 0) => new Date(2026, 11, 21, hours, minutes).getTime();

const rule = (fields: Partial<ScreenTimeRule>): ScreenTimeRule => ({
  id: "rule",
  name: "",
  enabled: true,
  scope: "projects",
  projects: [{ keys: ["env:project"], label: "Project" }],
  days: [0, 1, 2, 3, 4, 5, 6],
  when: { kind: "daily-limit", minutes: 15 },
  lockStyle: "wait",
  waitSeconds: 30,
  unlockMinutes: 15,
  message: "",
  phrase: "",
  ...fields,
});

describe("screen time", () => {
  it("locks hours that run past midnight on both sides of it", () => {
    const night = { start: "23:00", end: "07:00" };
    expect(isInLockedHours(night, at(23, 30))).toBe(true);
    expect(isInLockedHours(night, at(6, 59))).toBe(true);
    expect(isInLockedHours(night, at(7, 0))).toBe(false);
    expect(isInLockedHours(night, at(12))).toBe(false);
    // 2026-12-21 is a Monday: the night that starts Sunday covers Monday morning.
    expect(isInLockedHours(night, at(6), [0])).toBe(true);
    expect(isInLockedHours(night, at(23, 30), [0])).toBe(false);
  });

  it("shows the strictest lock, and an open window lets the chat through", () => {
    const rules = [
      rule({ id: "wait" }),
      rule({
        id: "block",
        scope: "app",
        when: { kind: "hours", start: "23:00", end: "07:00" },
        lockStyle: "block",
      }),
    ];
    const used = { wait: { usedMs: 20 * 60_000, openUntil: 0 } };
    expect(findScreenTimeLock(rules, "env:project", used, at(23, 30))?.rule.id).toBe("block");
    expect(findScreenTimeLock(rules, "env:project", used, at(12))?.rule.id).toBe("wait");
    expect(findScreenTimeLock(rules, "env:other", used, at(12))).toBeNull();
    const open = { wait: { usedMs: 20 * 60_000, openUntil: at(12, 10) } };
    expect(findScreenTimeLock(rules, "env:project", open, at(12))).toBeNull();
  });

  it("matches a typed phrase regardless of case and spacing", () => {
    expect(phraseMatches("  i choose   this ", "I choose this")).toBe(true);
    expect(phraseMatches("I choose", "I choose this")).toBe(false);
  });
});
