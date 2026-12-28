// Personal build: who did what in the chat-style conversation, read from the timeline's entries.
// A turn is a list of slots: the messages in it, what happened to the chat meanwhile, and the
// stretches of work between them. Work never runs across a message or an event.
// chatTimelineRows.ts draws the slots; the fold lookup for find and citations reads them too.
import { MessageId, type RunId } from "@t3tools/contracts/baseSchemas";
import {
  isCompactionCommandMessage,
  type OrchestrationV2ModelSwitch,
} from "@t3tools/contracts/orchestrationV2";
import { mSource } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import type { TimelineEntry, WorkLogEntry } from "../../session-logic";
import type { ChatMessage } from "../../types";
import { workEntryMessageToUserText } from "./messageToUser";
import {
  deriveTerminalAssistantMessageIds,
  deriveUnsettledRunId,
  MESSAGE_TO_USER_ID_PREFIX,
  timelineEntryRunId,
  timelineTurnFoldRunIdsByEntryId,
  type MessagesTimelineRowsInput,
} from "./MessagesTimeline.logic";
import type { HandoffTimelineRun } from "./V2LifecycleRow";

/** The agent and model a run used. */
export interface ChatSender {
  readonly instanceId: string;
  readonly model: string;
}

export type ChatTimelineRowsInput = MessagesTimelineRowsInput & {
  readonly runs?: ReadonlyArray<HandoffTimelineRun> | undefined;
  /** Names the agent of a turn whose run the server has not made yet. */
  readonly nextSender?: ChatSender | null | undefined;
  /** Messages that finished between your last visit and this one. */
  readonly unread?: { readonly after: string; readonly before: string } | null | undefined;
};

/** What deciding who did what needs; the fold lookup has no rows to lay out. */
type ChatModelInput = Pick<
  ChatTimelineRowsInput,
  | "timelineEntries"
  | "latestRun"
  | "runningRunId"
  | "isWorking"
  | "runlessWorkActive"
  | "activeTurnStartedAt"
  | "toolCallVisibility"
  | "revealedMessageId"
  | "pendingApprovalRequestIds"
  | "subagentRequests"
  | "runs"
>;

export type ChatStepKind = "step" | "event" | "hidden" | "stays" | "card";

/** Work between two messages or events. */
export interface ChatStretch {
  readonly kind: "stretch";
  key: string;
  readonly run: ChatRun;
  readonly startedAt: string;
  endedAt: string;
  readonly entries: TimelineEntry[];
  live: boolean;
  /** Updates handled without a message; consecutive runs of one agent share a stretch. */
  quietUpdates: number;
}

type MessageEntry = Extract<TimelineEntry, { kind: "message" }>;

export type ChatSlot =
  | ChatStretch
  | { readonly kind: "user"; readonly run: ChatRun; readonly entry: MessageEntry }
  | { readonly kind: "event"; readonly run: ChatRun; readonly entry: TimelineEntry }
  | {
      readonly kind: "bubble";
      readonly run: ChatRun;
      readonly entry: MessageEntry;
      readonly chat: "answer" | "to-user";
    };

export interface ChatRun {
  readonly key: string;
  readonly runId: RunId | null;
  readonly sender: ChatSender | null;
  readonly entries: TimelineEntry[];
  /** Background work started it, not a message from you. */
  wake: boolean;
  hasUserMessage: boolean;
  cutShort: boolean;
  live: boolean;
  quiet: boolean;
  modelSwitch: OrchestrationV2ModelSwitch | undefined;
}

function isSteer(message: Pick<ChatMessage, "role" | "inputIntent">): boolean {
  return (
    message.role === "user" &&
    (message.inputIntent === "steer" || message.inputIntent === "promoted_queued_to_steer")
  );
}

/** The agent's note to itself for picking up in the copy of the project it moved to. */
export function isWorktreeMoveNote(message: Pick<ChatMessage, "id" | "role">): boolean {
  return message.role === "user" && /^message:mcp:.+:worktree-continuation:/u.test(message.id);
}

function workEntryIsNotification(entry: WorkLogEntry): boolean {
  return entry.itemType === "notification";
}

/** What the agent said about an update it kept quiet. */
export function quietStatusOf(entry: WorkLogEntry): string | null {
  const item = entry.projectedItem?.item;
  return item?.type === "notification" ? (item.handledQuietly ?? null) : null;
}

const messagesToUser = new WeakMap<TimelineEntry, TimelineEntry>();

/** The agent's send_to_user calls, as the agent speaking. */
function withMessagesToUser(entries: ReadonlyArray<TimelineEntry>): ReadonlyArray<TimelineEntry> {
  return entries.map((entry) => {
    if (entry.kind !== "work" && entry.kind !== "sent-message") return entry;
    const cached = messagesToUser.get(entry);
    if (cached) return cached;
    // Upstream turns a finished send_to_user call into a sent-message entry.
    const text = entry.kind === "work" ? workEntryMessageToUserText(entry.entry) : entry.text;
    if (text === null) return entry;
    const callId = entry.kind === "work" ? (entry.entry.toolCallId ?? entry.id) : entry.id;
    const message: TimelineEntry = {
      id: entry.id,
      kind: "message",
      createdAt: entry.createdAt,
      ...(entry.attempt === undefined ? {} : { attempt: entry.attempt }),
      message: {
        id: MessageId.make(`${MESSAGE_TO_USER_ID_PREFIX}${callId}`),
        role: "assistant",
        text,
        runId: (entry.kind === "work" ? entry.entry.runId : entry.runId) ?? null,
        streaming: false,
        createdAt: entry.createdAt,
        updatedAt: entry.createdAt,
      },
    };
    messagesToUser.set(entry, message);
    return message;
  });
}

const detachedWakes = new WeakMap<WorkLogEntry, Extract<TimelineEntry, { kind: "work" }>>();
const attachedWakes = new WeakMap<WorkLogEntry, WorkLogEntry>();

/**
 * Upstream folds a delegated task's wake into the turn that started the task, which would put
 * that wake's work above a message it had nothing to do with. It matches on the projected item.
 */
function withDetachedWakes(entries: ReadonlyArray<TimelineEntry>): ReadonlyArray<TimelineEntry> {
  return entries.map((entry) => {
    if (entry.kind !== "work" || !workEntryIsNotification(entry.entry)) return entry;
    const item = entry.entry.projectedItem?.item;
    if (item?.type !== "notification" || item.source.kind !== "delegated_task") return entry;
    const cached = detachedWakes.get(entry.entry);
    if (cached) return cached;
    const { projectedItem: _projectedItem, ...work } = entry.entry;
    const detached = { ...entry, entry: work };
    detachedWakes.set(entry.entry, detached);
    attachedWakes.set(work, entry.entry);
    return detached;
  });
}

/** The entry a row should draw for one `withDetachedWakes` changed. */
export function attachedWorkEntry(entry: WorkLogEntry): WorkLogEntry {
  return attachedWakes.get(entry) ?? entry;
}

function entryRunId(entry: TimelineEntry): RunId | null {
  if (entry.kind === "message") return entry.message.runId ?? null;
  if (entry.kind === "event") return entry.projectedItem.item.runId;
  return timelineEntryRunId(entry);
}

function entryEnd(entry: TimelineEntry): string {
  if (entry.kind === "message") return entry.message.updatedAt;
  const item =
    entry.kind === "work"
      ? entry.entry.projectedItem?.item
      : entry.kind === "event" && entry.projectedItem.item.type !== "subagent"
        ? entry.projectedItem.item
        : undefined;
  const completedAt = item?.completedAt ? new Date(item.completedAt.epochMilliseconds) : null;
  const completed = completedAt?.toISOString() ?? entry.createdAt;
  return completed > entry.createdAt ? completed : entry.createdAt;
}

function isCompaction(entry: TimelineEntry): boolean {
  return entry.kind === "message"
    ? isCompactionCommandMessage(entry.message)
    : entry.kind === "work" && entry.entry.sourceActivityKind === "context-compaction";
}

/** Compacting holds a turn back, and a turn asked only to compact has nothing else to do. */
function isHeldByCompaction(run: ChatRun): boolean {
  const last = run.entries.at(-1);
  if (last === undefined || !isCompaction(last)) return false;
  return (
    (last.kind === "work" && last.entry.toolLifecycleStatus === "inProgress") ||
    run.entries.every(isCompaction)
  );
}

function isStop(entry: TimelineEntry): boolean {
  return entry.kind === "event" && entry.projectedItem.item.type === "run_interrupt_result";
}

function isFailure(entry: TimelineEntry): boolean {
  return (
    entry.kind === "work" &&
    entry.entry.itemType === "error" &&
    entry.entry.toolLifecycleStatus === "failed"
  );
}

/** Where an entry shows while its work line is folded. */
export function chatStepKind(
  entry: TimelineEntry,
  input: Pick<ChatTimelineRowsInput, "pendingApprovalRequestIds" | "subagentRequests">,
): ChatStepKind {
  if (entry.kind === "message") return "step";
  if (entry.kind === "work") {
    const work = entry.entry;
    const item = work.projectedItem?.item;
    if (work.itemType === "system_notice" || work.sourceActivityKind === "context-compaction") {
      return "event";
    }
    if (
      work.tone === "error" ||
      work.sourceActivityKind === "runtime.error" ||
      (work.itemType === "error" && work.toolLifecycleStatus !== "completed") ||
      work.questionAnswer !== undefined ||
      (item?.type === "approval_request" &&
        input.pendingApprovalRequestIds?.has(item.requestId) === true)
    ) {
      return "stays";
    }
    return work.itemType === "thread_created" ? "card" : "step";
  }
  if (entry.kind !== "event") return "card";
  const { item } = entry.projectedItem;
  switch (item.type) {
    case "run_interrupt_result":
    case "fork":
      return "event";
    // The stop itself, or the switch line above your message, says these.
    case "run_interrupt_request":
      return "hidden";
    case "handoff":
      return item.status === "failed" ? "stays" : "hidden";
    case "subagent":
      return item.status === "failed" ||
        item.status === "waiting" ||
        (item.childThreadId !== null && input.subagentRequests?.has(item.childThreadId))
        ? "stays"
        : "step";
    default:
      return "card";
  }
}

function newRun(key: string, runId: RunId | null, sender: ChatSender | null): ChatRun {
  return {
    key,
    runId,
    sender,
    entries: [],
    wake: false,
    hasUserMessage: false,
    cutShort: false,
    live: false,
    quiet: false,
    modelSwitch: undefined,
  };
}

/** Groups entries by the run they belong to on screen, in order. */
function groupRuns(entries: ReadonlyArray<TimelineEntry>, input: ChatModelInput) {
  const senders = new Map<string, ChatSender>(
    (input.runs ?? []).map((run) => [
      run.id,
      { instanceId: run.providerInstanceId, model: run.modelSelection.model },
    ]),
  );
  const promptIndex = new Map<string, number>();
  for (const [index, entry] of entries.entries()) {
    if (entry.kind !== "message" || entry.message.role !== "user" || isSteer(entry.message))
      continue;
    if (entry.message.runId !== null) promptIndex.set(entry.message.runId, index);
  }
  const runs: ChatRun[] = [];
  const byKey = new Map<string, ChatRun>();
  const start = (key: string, runId: RunId | null): ChatRun => {
    const run = newRun(key, runId, (runId === null ? null : senders.get(runId)) ?? null);
    runs.push(run);
    byKey.set(key, run);
    return run;
  };
  let current: ChatRun | null = null;
  for (const [index, entry] of entries.entries()) {
    const runId = entryRunId(entry);
    const prompt =
      entry.kind === "message" && entry.message.role === "user" && !isSteer(entry.message);
    if (prompt) {
      const key: string = runId ?? `runless:${entry.id}`;
      if (current?.key !== key) current = start(key, runId);
      const item = entry.projectedItem?.item;
      if (item?.type === "user_message") current.modelSwitch ??= item.modelSwitch;
      if (isWorktreeMoveNote(entry.message)) current.wake = true;
      else current.hasUserMessage = true;
    } else if (
      current === null ||
      // A resumed subagent keeps its place among a newer run's work, so only a new run takes over.
      (runId !== null &&
        runId !== current.key &&
        !byKey.has(runId) &&
        (promptIndex.get(runId) ?? -1) < index)
    ) {
      current = start(runId ?? "runless", runId);
      current.wake = entry.kind === "work" && workEntryIsNotification(entry.entry);
    }
    if (entry.kind === "message" && isSteer(entry.message)) current.hasUserMessage = true;
    current.entries.push(entry);
    if (isStop(entry) || isFailure(entry)) {
      const owner = (runId === null ? undefined : byKey.get(runId)) ?? current;
      owner.cutShort = true;
    }
  }
  return runs;
}

/**
 * Steers the agent hasn't read. A provider that reports reading them marks one pending until then,
 * a moment after the server first records it as done, so a new steer also waits for that or for the
 * agent to go on after it.
 */
function unreadSteersOf(run: ChatRun): ReadonlySet<TimelineEntry> {
  const unread = new Set<TimelineEntry>();
  let agentWentOn = false;
  for (const entry of run.entries.toReversed()) {
    if (entry.kind !== "message" || !isSteer(entry.message)) {
      agentWentOn = true;
      continue;
    }
    const untouched = entry.message.updatedAt === entry.message.createdAt;
    if (entry.projectedItem?.item.status === "pending" || (untouched && !agentWentOn)) {
      unread.add(entry);
    }
  }
  return unread;
}

/**
 * What the agent had just said when its work broke off: at a steer it read, or at the end of the
 * run. An unread steer breaks nothing off, and a line that leads into a step ("Retrying:") is
 * part of that step.
 */
function lastWords(run: ChatRun, unread: ReadonlySet<TimelineEntry>): ReadonlySet<string> {
  const ids = new Set<string>();
  let words: MessageEntry | null = null;
  for (const entry of run.entries) {
    if (entry.kind === "message") {
      if (unread.has(entry)) continue;
      if (words && isSteer(entry.message) && !words.message.text.trimEnd().endsWith(":")) {
        ids.add(words.id);
      }
      words = entry.message.role === "assistant" ? entry : null;
    } else if (!isStop(entry) && !isFailure(entry) && !isAside(entry)) {
      words = null;
    }
  }
  if (words && !run.live) ids.add(words.id);
  return ids;
}

function isAside(entry: TimelineEntry): boolean {
  return (
    entry.kind === "work" &&
    (entry.entry.itemType === "reasoning" || entry.entry.itemType === "system_notice")
  );
}

function isToUser(entry: MessageEntry): boolean {
  return entry.message.id.startsWith(MESSAGE_TO_USER_ID_PREFIX);
}

function isBlank(entry: MessageEntry): boolean {
  return entry.message.text.trim() === "" && !entry.message.attachments?.length;
}

/** A finished wake with nothing for you: the agent said so, or it wrote nothing. */
function isQuietRun(run: ChatRun): boolean {
  if (!run.wake || run.live || run.cutShort || run.hasUserMessage) return false;
  let saidQuiet = false;
  let wrote = false;
  for (const entry of run.entries) {
    if (entry.kind === "work") {
      saidQuiet ||= quietStatusOf(entry.entry) !== null;
    } else if (entry.kind === "message" && entry.message.role === "assistant") {
      if (isToUser(entry)) return false;
      wrote ||= !isBlank(entry);
    } else if (chatStepKind(entry, {}) === "card") {
      return false;
    }
  }
  return saidQuiet || !wrote;
}

function sameSender(a: ChatSender | null, b: ChatSender | null): boolean {
  return (
    a === b || (a !== null && b !== null && a.instanceId === b.instanceId && a.model === b.model)
  );
}

export interface ChatModel {
  /** The entries the slots are made of; upstream's row pass must read the same ones. */
  readonly entries: ReadonlyArray<TimelineEntry>;
  readonly slots: ReadonlyArray<ChatSlot>;
  readonly unreadSteers: ReadonlySet<string>;
  readonly unsettledRunId: RunId | null;
}

export function deriveChatModel(
  input: ChatModelInput,
  resolve: MessageResolver = mSource,
): ChatModel {
  const original = withMessagesToUser(input.timelineEntries);
  const entries = withDetachedWakes(original);
  const zen = input.toolCallVisibility === "zen";
  const unsettledRunId = deriveUnsettledRunId(input.latestRun ?? null, input.runningRunId ?? null);
  const turnEnded = input.latestRun?.turnEnded === true;
  // Which of a finished run's texts upstream keeps in view. While a turn works upstream unfolds
  // the runs that led to it as well, so ask as if nothing did.
  const foldedIds = timelineTurnFoldRunIdsByEntryId(
    { ...input, timelineEntries: entries, isWorking: false, runlessWorkActive: false },
    resolve,
  );
  const terminalIds = deriveTerminalAssistantMessageIds(entries);

  const runs = groupRuns(original, input);
  const working = input.isWorking && !turnEnded;
  let liveRun: ChatRun | undefined;
  if (working) {
    liveRun =
      unsettledRunId === null ? runs.at(-1) : runs.find((run) => run.runId === unsettledRunId);
    if (liveRun === undefined && unsettledRunId !== null) {
      liveRun = newRun(unsettledRunId, unsettledRunId, null);
      runs.push(liveRun);
    }
    if (liveRun) liveRun.live = true;
  }

  const slots: ChatSlot[] = [];
  const unreadSteers = new Set<string>();
  for (const run of runs) {
    run.quiet = isQuietRun(run);
    const settled = run.runId === null || run.runId !== unsettledRunId;
    const unread = run.live ? unreadSteersOf(run) : new Set<TimelineEntry>();
    const last = lastWords(run, unread);
    const isBubble = (entry: MessageEntry) => {
      if (isToUser(entry)) return true;
      if (run.quiet) return false;
      if (last.has(entry.id) || zen) return true;
      if (run.live || run.cutShort) return false;
      return terminalIds.has(entry.message.id) || (settled && !foldedIds.has(entry.id));
    };
    const first = slots.length;
    const latest = input.latestRun?.runId === run.runId ? input.latestRun : null;
    let nextKey = run.key;
    let nextStart = latest?.startedAt ?? run.entries[0]?.createdAt ?? input.activeTurnStartedAt;
    let open: ChatStretch | null = null;
    const openStretch = (createdAt: string): ChatStretch => {
      if (open === null) {
        open = {
          kind: "stretch",
          key: nextKey,
          run,
          startedAt: nextStart ?? createdAt,
          endedAt: createdAt,
          entries: [],
          live: false,
          quietUpdates: 0,
        };
        slots.push(open);
      }
      return open;
    };
    const close = (endedAt: string) => {
      if (open !== null) open.endedAt = endedAt;
      open = null;
    };
    for (const entry of run.entries) {
      if (isCompaction(entry) || chatStepKind(entry, input) === "event") {
        close(entry.createdAt);
        slots.push({ kind: "event", run, entry });
        nextKey = `${run.key}:after:${entry.id}`;
        nextStart = entryEnd(entry);
        continue;
      }
      if (entry.kind === "message" && entry.message.role === "user") {
        if (unread.has(entry)) {
          unreadSteers.add(entry.id);
          continue;
        }
        close(entry.createdAt);
        slots.push({ kind: "user", run, entry });
        if (isSteer(entry.message)) {
          nextKey = `${run.key}:steer:${entry.id}`;
          nextStart = entry.createdAt;
        }
        if (isWorktreeMoveNote(entry.message)) openStretch(entry.createdAt);
        continue;
      }
      if (entry.kind === "message" && isBubble(entry)) {
        close(entry.message.updatedAt);
        const chat = isToUser(entry) ? "to-user" : "answer";
        slots.push({ kind: "bubble", run, entry, chat });
        nextKey = `${run.key}:after:${entry.id}`;
        nextStart = entry.message.updatedAt;
        continue;
      }
      const stretch = openStretch(entry.createdAt);
      stretch.entries.push(entry);
      const end = entryEnd(entry);
      if (end > stretch.endedAt) stretch.endedAt = end;
    }
    if (run.live) {
      if (!isHeldByCompaction(run)) {
        openStretch(nextStart ?? new Date(0).toISOString()).live = true;
      }
    } else if (!run.cutShort && !run.quiet) {
      foldTrailingWork(slots, first, input);
    }
    if (run.quiet) mergeQuietRun(slots, first, run);
  }
  return { entries, slots, unreadSteers, unsettledRunId };
}

/**
 * Steps a finished run took after its last message (closing its to-do list) belong with the work
 * above that message: a work line is only for the message under it.
 */
function foldTrailingWork(slots: ChatSlot[], first: number, input: ChatModelInput) {
  const bubbleIndex = slots.findLastIndex((slot) => slot.kind === "bubble");
  const trailing = slots[bubbleIndex + 1];
  if (trailing?.kind !== "stretch" || bubbleIndex < first) return;
  const steps = trailing.entries.filter((entry) => chatStepKind(entry, input) === "step");
  if (steps.length === 0) return;
  const rest = trailing.entries.filter((entry) => !steps.includes(entry));
  slots.splice(bubbleIndex + 1, 1, ...(rest.length > 0 ? [{ ...trailing, entries: rest }] : []));
  const above = slots[bubbleIndex - 1];
  if (bubbleIndex - 1 >= first && above?.kind === "stretch") above.entries.push(...steps);
  else slots.splice(bubbleIndex, 0, { ...trailing, entries: steps });
}

/** One line for updates an agent handled back to back; anything between them ends it. */
function mergeQuietRun(slots: ChatSlot[], first: number, run: ChatRun) {
  const index = slots.findLastIndex((slot) => slot.kind === "stretch");
  const stretch = slots[index];
  if (stretch?.kind !== "stretch" || index < first) return;
  stretch.quietUpdates = Math.max(
    1,
    run.entries.filter((entry) => entry.kind === "work" && workEntryIsNotification(entry.entry))
      .length,
  );
  const above = slots[index - 1];
  if (
    above?.kind === "stretch" &&
    above.quietUpdates > 0 &&
    sameSender(above.run.sender, run.sender)
  ) {
    above.entries.push(...stretch.entries);
    above.quietUpdates += stretch.quietUpdates;
    above.endedAt = stretch.endedAt;
    slots.splice(index, 1);
    return;
  }
  stretch.key = `quiet:${run.key}`;
}

/** The work line hiding each entry, for find and citations to open. */
export function chatFoldKeysByEntryId(
  input: ChatModelInput,
  resolve: MessageResolver,
): ReadonlyMap<string, RunId> {
  const keys = new Map<string, RunId>();
  for (const slot of deriveChatModel(input, resolve).slots) {
    if (slot.kind !== "stretch" || slot.live) continue;
    for (const entry of slot.entries) {
      if (chatStepKind(entry, input) === "step") keys.set(entry.id, slot.key as RunId);
    }
  }
  return keys;
}
