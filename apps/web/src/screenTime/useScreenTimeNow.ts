import { useEffect, useState } from "react";

const CLOCK_INTERVAL_MS = 15_000;

/** The current time, refreshed often enough to notice locked hours, limits and open windows ending. */
export function useScreenTimeNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a clock: locks start and end with the time of day
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    // The first tick catches up a clock that sat idle while no limit was on.
    const first = window.setTimeout(tick, 0);
    const interval = window.setInterval(tick, CLOCK_INTERVAL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
    };
  }, [active]);
  return now;
}
