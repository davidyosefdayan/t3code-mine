import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { collectLimitPools, type LimitAccount } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import { railRingOf } from "./weeklyLimit";

const WEEK_MINS = 7 * 24 * 60;

function account(
  key: string,
  usedPercent: number,
  resetsAt: string,
  window: { id: string; kind: "weekly" | "session"; mins: number } = {
    id: "seven_day",
    kind: "weekly",
    mins: WEEK_MINS,
  },
): LimitAccount {
  return {
    key,
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: key,
    email: undefined,
    plan: undefined,
    accentColor: undefined,
    environments: [],
    sourceLabel: null,
    redeem: null,
    limits: {
      checkedAt: "2026-09-10T12:00:00.000Z",
      windows: [
        {
          id: window.id,
          kind: window.kind,
          label: window.kind === "weekly" ? "Weekly" : "5-hour",
          usedPercent,
          windowDurationMins: window.mins,
          resetsAt,
        },
      ],
    },
  };
}

describe("railRingOf", () => {
  it("reads pace, time left and the next reset from the accounts behind a pooled week", () => {
    const now = Date.parse("2026-09-10T12:00:00.000Z");
    // Two days into one week and five days into the other.
    const accounts = [
      account("a", 10, "2026-09-15T12:00:00.000Z"),
      account("b", 90, "2026-09-12T12:00:00.000Z"),
    ];
    const ring = railRingOf(collectLimitPools(accounts, now)[0]!, now);
    expect(ring).toMatchObject({ remainingPercent: 50, pace: "on", timeLeftPercent: 50 });
    expect(ring?.nextReset?.resetsAt).toBe("2026-09-12T12:00:00.000Z");
  });

  it("says when the week runs out at this pace, and only if that is before it resets", () => {
    const now = Date.parse("2026-09-10T12:00:00.000Z");
    // Two days in with 60% used: the rest lasts one more day and a third.
    const fast = railRingOf(
      collectLimitPools([account("a", 60, "2026-09-15T12:00:00.000Z")], now)[0]!,
      now,
    );
    expect(fast?.runsOutInMs).toBeCloseTo((40 / 60) * 2 * 86_400_000);
    const slow = railRingOf(
      collectLimitPools([account("a", 10, "2026-09-15T12:00:00.000Z")], now)[0]!,
      now,
    );
    expect(slow?.runsOutInMs).toBeNull();
  });

  it("shows the 5-hour limit for an account that has no weekly one", () => {
    const now = Date.parse("2026-09-10T12:00:00.000Z");
    const session = { id: "five_hour", kind: "session" as const, mins: 300 };
    const ring = railRingOf(
      collectLimitPools([account("a", 30, "2026-09-10T14:00:00.000Z", session)], now)[0]!,
      now,
    );
    expect(ring?.remainingPercent).toBe(70);
  });
});
