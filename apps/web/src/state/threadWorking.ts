// Personal build: one "still working" decision, including Working's 2 s exit grace, that
// the Working group, the unread mark, the Dock badge, and the done beep all read, so a
// chat leaves Working, turns unread, and beeps together.
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { createInboxReturnTracker } from "@t3tools/client-runtime/state/thread-inbox";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useSyncExternalStore } from "react";

import { environmentThreadShells } from "./threads";

type Observation = ReturnType<ReturnType<typeof createInboxReturnTracker>["observe"]>;
type WorkingInput = Parameters<Observation["isWorking"]>[0];

// Upstream skips the hold for pinned chats, which never sit in its Working shelf;
// here a pinned chat works in Working too, so it gets the same hold.
const unpinned = (threads: readonly EnvironmentThreadShell[]) =>
  threads.map((thread) => (thread.pinnedAt == null ? thread : { ...thread, pinnedAt: null }));

export function createThreadWorkingSignal() {
  const tracker = createInboxReturnTracker();
  const listeners = new Set<() => void>();
  let observed: readonly EnvironmentThreadShell[] = [];
  let observation: Observation = tracker.observe(observed);
  let isWorking = (thread: WorkingInput) => observation.isWorking(thread);
  let version = 0;
  // A new function per change, so cached reads of it recompute.
  const changed = () => {
    const current = observation;
    isWorking = (thread) => current.isWorking(thread);
    version += 1;
    for (const listener of listeners) listener();
  };
  // An exit grace ran out: the tracker dropped its cached result, so look again.
  tracker.subscribe(() => {
    observation = tracker.observe(observed);
    changed();
  });
  return {
    observe(threads: readonly EnvironmentThreadShell[]) {
      observed = unpinned(threads);
      const before = observation;
      observation = tracker.observe(observed);
      if (
        observation !== before &&
        threads.some((thread) => observation.isWorking(thread) !== before.isWorking(thread))
      )
        changed();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isWorking: () => isWorking,
    version: () => version,
    returnedAt: (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
      observation.returnedAt(thread),
  };
}

export const threadWorking = createThreadWorkingSignal();

/** Feeds every chat to the tracker from app start, whichever page is open. */
export function startThreadWorkingTracker(registry: AtomRegistry.AtomRegistry): () => void {
  return registry.subscribe(
    environmentThreadShells.quietThreadShellsAtom,
    (threads) => threadWorking.observe(threads),
    { immediate: true },
  );
}

/** Whether a chat is still in Working; changes identity whenever any chat moves. */
export function useThreadIsWorking() {
  return useSyncExternalStore(threadWorking.subscribe, threadWorking.isWorking);
}
