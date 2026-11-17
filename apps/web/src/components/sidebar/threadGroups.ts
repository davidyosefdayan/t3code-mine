// Personal build: the thread list's groups (Needs you, Pinned, Open,
// Working, Snoozed, Settled) and each row's preview line. Sidebar.tsx
// keeps upstream's partition and calls into these.
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { collectAssistantCitations } from "@t3tools/shared/assistantCitations";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import type { SidebarThreadSummary } from "../../types";
import { liveWorkLine } from "../liveWorkLine";
import { sidebarMessagePreview } from "../messagePreview";
import { threadWaitingOnYou } from "../needsYouCount";
import {
  isThreadWorking as isSidebarThreadWorking,
  sortWorkingThreadsBySend,
} from "@t3tools/client-runtime/state/thread-inbox";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { firstValidTimestampMs, sortArrangedThreads } from "../Sidebar.logic";
import { getVisibleSidebarGroupThreads } from "../Sidebar.visibility";

/** Groups that collapse from their title. Snoozed and Settled keep upstream's
    own shelf toggles. */
export type SidebarGroupId = "drafts" | "waiting-on-you" | "pinned" | "open" | "working";

const COLLAPSED_GROUPS_STORAGE_KEY = "t3code:sidebar-collapsed-groups";
const CollapsedGroupsSchema = Schema.Array(Schema.String);
const NO_COLLAPSED_GROUPS: readonly string[] = [];

export function useCollapsedSidebarGroups() {
  const [collapsed, setCollapsed] = useLocalStorage(
    COLLAPSED_GROUPS_STORAGE_KEY,
    NO_COLLAPSED_GROUPS,
    CollapsedGroupsSchema,
  );
  return {
    isCollapsed: (group: SidebarGroupId) => collapsed.includes(group),
    toggle: (group: SidebarGroupId) =>
      setCollapsed((current) =>
        current.includes(group) ? current.filter((id) => id !== group) : [...current, group],
      ),
  };
}

function threadKeyOf(thread: Pick<EnvironmentThreadShell, "environmentId" | "id">): string {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

/** A collapsed group keeps only the open chat's row, like upstream's shelves. */
export function visibleGroupThreads(
  threads: readonly EnvironmentThreadShell[],
  collapsed: boolean,
  routeThreadKey: string | null,
): readonly EnvironmentThreadShell[] {
  return getVisibleSidebarGroupThreads({
    threads,
    collapsed,
    routeThreadKey,
    threadKey: threadKeyOf,
  });
}

/** Pinned and Open are homes you arrange; Needs you and Working are
    states a chat joins and leaves, pinned or not. Needs you outranks
    Working, so a chat that needs you never hides under Working. Unread is a
    dot on the row, not a group. */
export function sidebarThreadState(
  thread: EnvironmentThreadShell,
  isWorking: (thread: EnvironmentThreadShell) => boolean = isSidebarThreadWorking,
): "waiting-on-you" | "working" | null {
  if (threadWaitingOnYou(thread) !== null) return "waiting-on-you";
  return isWorking(thread) ? "working" : null;
}

/** Personal build: how Pinned and Open list their chats. Custom is the order you drag. */
export const THREAD_LIST_SORTS = ["custom", "activity", "created"] as const;
export type ThreadListSort = (typeof THREAD_LIST_SORTS)[number];
export const THREAD_SORT_DIRECTIONS = ["newest", "oldest"] as const;
export type ThreadSortDirection = (typeof THREAD_SORT_DIRECTIONS)[number];

// The same moment the row's time shows, so the list reads in that order.
const lastActivityMs = (thread: EnvironmentThreadShell) =>
  firstValidTimestampMs(resolveThreadActivityTimestamp(thread) ?? thread.createdAt);

/** By last activity (the time each row shows) or by when the chat was created. */
export function sortThreadsBy<T extends EnvironmentThreadShell>(
  threads: readonly T[],
  sort: Exclude<ThreadListSort, "custom">,
  direction: ThreadSortDirection,
): T[] {
  const timeOf =
    sort === "activity" ? lastActivityMs : (thread: T) => firstValidTimestampMs(thread.createdAt);
  const sign = direction === "newest" ? -1 : 1;
  return threads.toSorted((left, right) => sign * (timeOf(left) - timeOf(right)));
}

// Homes keep your order, and anything that arrives without a drag (a new
// chat, a fresh pin, a restored chat) lands at the bottom.
export function sortPinnedHome<T extends EnvironmentThreadShell>(threads: readonly T[]): T[] {
  return sortArrangedThreads(
    threads,
    (thread) => thread.pinOrderKey,
    (thread) => thread.pinnedAt ?? thread.createdAt,
  );
}

export function sortOpenHome<T extends EnvironmentThreadShell>(threads: readonly T[]): T[] {
  return sortArrangedThreads(
    threads,
    (thread) => thread.activeOrderKey,
    (thread) => thread.unsettledAt ?? thread.createdAt,
  );
}

/** Needs you is a queue, oldest at the top, by when each chat started
    waiting. */
export function sortWaitingOnYouBySince<T extends EnvironmentThreadShell>(
  threads: readonly T[],
): T[] {
  return threads.toSorted(
    (left, right) =>
      firstValidTimestampMs(threadWaitingOnYou(left)?.since ?? null) -
      firstValidTimestampMs(threadWaitingOnYou(right)?.since ?? null),
  );
}

/** By the last message you sent, newest at the bottom; finishing and waking
    again do not move a row. */
export function sortWorkingByLastSend<T extends EnvironmentThreadShell>(
  threads: readonly T[],
): T[] {
  return sortWorkingThreadsBySend(threads).toReversed();
}

/** The row's gray preview line. Unsent text first, then what a Needs you mark
    is for, why a run failed, what a working chat is doing now, else the latest
    reply. */
export function threadRowPreview(input: {
  readonly thread: SidebarThreadSummary;
  readonly status: ThreadListStatus;
  readonly draftPrompt: string | null;
}): string | null {
  const { thread, status, draftPrompt } = input;
  if (draftPrompt) {
    const draft = sidebarMessagePreview(
      draftWithQuotesAsWords(
        replaceComposerContextReferences(draftPrompt, (occurrence) => occurrence.label),
      ),
    );
    if (draft) return draft;
  }
  if (thread.waitingOnYou?.reason) return thread.waitingOnYou.reason;
  const failure = status === "failed" ? sidebarMessagePreview(thread.runtime?.lastError) : null;
  const working = status === "working" ? liveWorkLine(thread) : null;
  return failure || working || sidebarMessagePreview(thread.latestVisibleMessage?.text);
}

/** A cited answer reads as what you wrote about it, or the quote itself, not "Assistant quote". */
function draftWithQuotesAsWords(prompt: string): string {
  let result = "";
  let cursor = 0;
  for (const { citation, start, end } of collectAssistantCitations(prompt)) {
    const comment = citation.comment?.trim();
    result += `${prompt.slice(cursor, start)} ${comment || `“${citation.text}”`} `;
    cursor = end;
  }
  return result + prompt.slice(cursor);
}
