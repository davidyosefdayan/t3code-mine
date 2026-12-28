// Personal build: where a page's sidebar lets the page draw its list (Pull
// requests, Issues), so the list sits in the sidebar like the thread list while
// its state stays in the page. One page shows at a time, so one slot serves all.
import { useSyncExternalStore } from "react";

let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

function setPageSidebarSlot(element: HTMLElement | null): void {
  if (slot === element) return;
  slot = element;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function usePageSidebarSlot(): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => slot,
    () => null,
  );
}

export function PageSidebarSlot() {
  return <div ref={setPageSidebarSlot} className="flex min-h-0 min-w-0 flex-1 flex-col" />;
}
