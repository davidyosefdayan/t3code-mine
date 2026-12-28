import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { useLocation } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import { useClientSettings } from "../hooks/useSettings";
import { useOwnerWindow } from "../lib/ownerWindow";
import { findScreenTimeLock, ruleLockReason } from "./screenTime.logic";
import { ScreenTimeLockScreen } from "./ScreenTimeLockScreen";
import { useScreenTimeNow } from "./useScreenTimeNow";
import {
  addScreenTimeUsage,
  anyAppWindowInFront,
  projectsInFront,
  publishScreenTimeBlocked,
  registerShownChat,
  useScreenTimeStates,
} from "./screenTimeStore";

const CLOCK_INTERVAL_MS = 15_000;

/**
 * Shows a chat, or its lock screen while a screen time limit covers its project. An unlocked
 * chat registers itself so its project's minutes are counted while it's in front.
 */
export function ScreenTimeGate({
  projectRef,
  children,
}: {
  projectRef: ScopedProjectRef | null;
  children: ReactNode;
}) {
  const rules = useClientSettings((settings) => settings.screenTimeRules);
  const states = useScreenTimeStates();
  const ownerWindow = useOwnerWindow();
  const active = rules.some((rule) => rule.enabled);
  const now = useScreenTimeNow(active);
  const projectKey = projectRef === null ? null : scopedProjectKey(projectRef);
  const lock = active ? findScreenTimeLock(rules, projectKey, states, now) : null;
  const shown = active && lock === null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the usage tracker which project is on screen in which window
  useEffect(() => {
    if (!shown) return;
    return registerShownChat(projectKey, ownerWindow);
  }, [shown, projectKey, ownerWindow]);

  if (lock !== null) return <ScreenTimeLockScreen lock={lock} ownerWindow={ownerWindow} />;
  return children;
}

/** Covers the whole window while an app-wide limit is locked. Settings stay reachable. */
export function ScreenTimeAppGate() {
  const rules = useClientSettings((settings) => settings.screenTimeRules);
  const states = useScreenTimeStates();
  const pathname = useLocation({ select: (location) => location.pathname });
  const active = rules.some((rule) => rule.enabled && rule.scope === "app");
  const now = useScreenTimeNow(active);
  useScreenTimeTracker();
  const everything =
    active && findScreenTimeLock(rules, null, states, now, { appOnly: true }) !== null;
  const projectKeys = new Set<string>();
  for (const rule of rules) {
    if (rule.scope !== "projects" || !rule.enabled) continue;
    if (ruleLockReason(rule, states[rule.id], now) === null) continue;
    for (const project of rule.projects) for (const key of project.keys) projectKeys.add(key);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shares what's blocked with sidebar rows outside this tree
  useEffect(() => publishScreenTimeBlocked({ everything, projectKeys }));
  if (!active || pathname.startsWith("/settings")) return null;
  const lock = findScreenTimeLock(rules, null, states, now, { appOnly: true });
  if (lock === null) return null;
  return <ScreenTimeLockScreen lock={lock} ownerWindow={window} fullWindow />;
}

/** Adds the time since the last tick to every limit whose project, or app, is in front. */
function useScreenTimeTracker() {
  const rules = useClientSettings((settings) => settings.screenTimeRules);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- samples which windows are in front to count minutes used toward daily limits
  useEffect(() => {
    const counted = rules.filter((rule) => rule.enabled && rule.when.kind === "daily-limit");
    if (counted.length === 0) return;
    let last = Date.now();
    const interval = window.setInterval(() => {
      const now = Date.now();
      // A sleeping computer or a throttled timer doesn't count as time spent.
      const elapsed = Math.min(now - last, CLOCK_INTERVAL_MS * 2);
      last = now;
      const appInFront = anyAppWindowInFront();
      if (!appInFront) return;
      const projects = projectsInFront();
      const ids = counted
        .filter((rule) =>
          rule.scope === "app"
            ? true
            : rule.projects.some((project) => project.keys.some((key) => projects.has(key))),
        )
        .map((rule) => rule.id);
      addScreenTimeUsage(ids, elapsed);
    }, CLOCK_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [rules]);
}
