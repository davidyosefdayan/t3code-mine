// Personal build: the chat-style conversation as a small pass over upstream's rows,
// so its folds and the "Tool calls in chat" setting apply. send_to_user calls become
// messages, a turn's last text is its answer bubble, and a working turn shows upstream's
// live steps on a rail under a "Working for" line, above a typing bubble.
import { workEntryMessageToUserText } from "./messageToUser";
import { MessageId, RunId } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { msg, mSource } from "gt-react";
import { type MessageResolver } from "../../i18n/messages";

import { type TimelineEntry, type WorkLogEntry } from "../../session-logic";
import {
  deriveMessagesTimelineRows,
  deriveTerminalAssistantMessageIds,
  deriveUnsettledRunId,
  groupOwnUserMessage,
  MESSAGE_TO_USER_ID_PREFIX,
  timelineTurnFoldRunIdsByEntryId,
  type MessagesTimelineRow,
  type MessagesTimelineRowsInput,
} from "./MessagesTimeline.logic";

import type { ChatMessage } from "../../types";

type Row = MessagesTimelineRow;

export type ChatTimelineRowsInput = MessagesTimelineRowsInput;

export const CHAT_TYPING_ROW_ID = "chat-typing-row";

/**
 * A steer the agent hasn't read: pending on the server, or just sent and not yet there (only a
 * message still on its way has no run), so it never flashes filled before turning dashed.
 */
export function isUnreadSteerMessage(
  message: Pick<ChatMessage, "role" | "inputIntent" | "runId">,
  status: string | undefined,
): boolean {
  return (
    message.role === "user" &&
    (message.inputIntent === "steer" || message.inputIntent === "promoted_queued_to_steer") &&
    (status === "pending" || (status === undefined && message.runId === null))
  );
}

function isUnreadSteer(row: Row): boolean {
  return (
    row.kind === "message" && isUnreadSteerMessage(row.message, row.projectedItem?.item.status)
  );
}

function isChatEventEntry(entry: WorkLogEntry): boolean {
  return entry.itemType === "notification" || entry.itemType === "system_notice";
}

/** A single notice or notification, which reads as its own event row, never a step. */
function isChatEventRow(row: Row): boolean {
  if (row.kind !== "work" || row.groupedEntries.length !== 1) return false;
  const [entry] = row.groupedEntries;
  return entry !== undefined && isChatEventEntry(entry);
}

/** How long a working stretch ran before you sent a message mid-turn. */
function stretchDuration(startIso: string | null, endIso: string, resolve: MessageResolver) {
  const ms = Date.parse(endIso) - Date.parse(startIso ?? "");
  if (!Number.isFinite(ms)) return null;
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds < 60 ? resolve(msg`${{ seconds }}s`) : formatDuration(seconds * 1000, resolve);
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

/** A turn's last text is its answer, unless its own run is still working. */
function chatAnswers(input: ChatTimelineRowsInput, entries: ReadonlyArray<TimelineEntry>) {
  const unsettledRunId = deriveUnsettledRunId(input.latestRun ?? null, input.runningRunId ?? null);
  const runlessActive = input.isWorking && input.runlessWorkActive === true;
  const terminalIds = deriveTerminalAssistantMessageIds(entries);
  const isAnswer = (message: { id: MessageId; runId: RunId | null }) =>
    terminalIds.has(message.id) &&
    (message.runId === null
      ? !runlessActive
      : !input.isWorking || message.runId !== unsettledRunId);
  return { terminalIds, isAnswer };
}

/**
 * What the agent last said before a steer it read: Claude and Codex read a steer between
 * steps, so that message was finished and the agent saw all of it. It reads as a reply.
 * An unread steer only sits where it was sent; the line before it ("Retrying:") is still
 * mid-step, so it stays a step.
 */
function repliesBeforeSteers(entries: ReadonlyArray<TimelineEntry>): ReadonlySet<string> {
  const ids = new Set<string>();
  let lastReply: string | null = null;
  for (const entry of entries) {
    if (entry.kind === "work" && entry.entry.itemType === "reasoning") continue;
    if (
      entry.kind === "message" &&
      isUnreadSteerMessage(entry.message, entry.projectedItem?.item.status)
    )
      continue;
    if (entry.kind === "message" && entry.message.role === "assistant") {
      lastReply = entry.message.text.trimEnd().endsWith(":") ? null : entry.message.id;
      continue;
    }
    if (
      lastReply !== null &&
      entry.kind === "message" &&
      entry.message.role === "user" &&
      (entry.message.inputIntent === "steer" ||
        entry.message.inputIntent === "promoted_queued_to_steer")
    )
      ids.add(lastReply);
    lastReply = null;
  }
  return ids;
}

function isMessageToUser(row: Extract<Row, { kind: "message" }>): boolean {
  return row.message.id.startsWith(MESSAGE_TO_USER_ID_PREFIX);
}

/** Errors, events, questions and waiting approvals stay in view when the live steps fold. */
function staysBesideLiveSteps(row: Extract<Row, { kind: "work" }>, input: ChatTimelineRowsInput) {
  return row.groupedEntries.some((entry) => {
    const item = entry.projectedItem?.item;
    return (
      isChatEventEntry(entry) ||
      entry.tone === "error" ||
      entry.sourceActivityKind === "runtime.error" ||
      entry.itemType === "error" ||
      entry.itemType === "thread_created" ||
      entry.questionAnswer !== undefined ||
      (item?.type === "approval_request" &&
        input.pendingApprovalRequestIds?.has(item.requestId) === true)
    );
  });
}

function asBubble(row: Extract<Row, { kind: "message" }>, chat: "answer" | "to-user"): Row {
  return {
    ...row,
    chat,
    showAssistantMeta: true,
    showAssistantCopyButton: true,
    assistantCopyStreaming: row.message.streaming,
  };
}

/** Rows a "Worked for" fold shows when opened, so they sit on its rail. */
function openedFoldRowIds(
  rows: ReadonlyArray<Row>,
  input: ChatTimelineRowsInput,
  resolve: MessageResolver,
) {
  const openRunIds = new Set(
    rows.flatMap((row) => (row.kind === "turn-fold" && row.expanded ? [row.runId] : [])),
  );
  if (openRunIds.size === 0) return null;
  const foldByEntryId = timelineTurnFoldRunIdsByEntryId(input, resolve);
  const ids = new Set<string>();
  for (const row of rows) {
    const entryId = row.id
      .replace(/^work-toggle:/u, "")
      .replace(/^work-group:(.*):details$/u, "$1");
    const runId = foldByEntryId.get(entryId);
    if (runId !== undefined && openRunIds.has(runId)) ids.add(row.id);
  }
  return ids;
}

/**
 * Upstream's rows with the chat's look. While a turn works, upstream's "Working for"
 * row becomes a line you can fold, open at first; its live steps sit on a rail under
 * it. Once the answer lands, upstream folds the turn into "Worked for" as usual.
 */
export function deriveChatTimelineRows(
  rawInput: ChatTimelineRowsInput,
  resolve: MessageResolver = mSource,
): Row[] {
  const input = { ...rawInput, timelineEntries: withMessagesToUser(rawInput.timelineEntries) };
  const upstreamRows = deriveMessagesTimelineRows(input, resolve);
  const zen = input.toolCallVisibility === "zen";
  const { terminalIds, isAnswer } = chatAnswers(input, input.timelineEntries);
  const beforeSteer = repliesBeforeSteers(input.timelineEntries);
  const onRail = openedFoldRowIds(upstreamRows, input, resolve);
  const unsettledRunId = deriveUnsettledRunId(input.latestRun ?? null, input.runningRunId ?? null);
  const workingIndex = input.isWorking
    ? upstreamRows.findIndex((row) => row.kind === "working")
    : -1;
  // Upstream starts the live part after the turn's latest notice ("Delegated task finished"),
  // so a notice mid-turn dropped everything before it off the rail. The live turn starts at
  // your message that started the running run; a run with none (a wake) keeps upstream's start.
  const turnStartIndex = upstreamRows.findLastIndex(
    (row) =>
      row.kind === "message" &&
      row.message.role === "user" &&
      row.message.inputIntent !== "steer" &&
      row.message.inputIntent !== "promoted_queued_to_steer",
  );
  const turnStart = upstreamRows[turnStartIndex];
  const liveStart =
    workingIndex >= 0 &&
    unsettledRunId !== null &&
    turnStart?.kind === "message" &&
    turnStart.message.runId === unsettledRunId &&
    turnStartIndex + 1 < workingIndex
      ? turnStartIndex + 1
      : workingIndex;
  // Each turn's live steps start open; the set records a fold you closed.
  const workRowId = `chat-work:${unsettledRunId ?? "runless"}`;
  const isOpen = (id: string) => !(input.expandedWorkGroupIds?.has(id) ?? false);
  let stepsOpen = isOpen(workRowId);
  // A message you send mid-turn ends one working stretch; the agent's reply to it starts the next.
  let stretchIndex = -1;

  const rows: Row[] = [];
  let compacting = false;
  // The turn's "Working for" or "Worked for" line; notices after it move above it.
  let turnHeaderIndex = -1;
  // A steer the agent hasn't read waits at the bottom, like a queued message; once read
  // it takes its place in the turn.
  const unreadSteers: Row[] = [];
  for (const [index, row] of upstreamRows.entries()) {
    // The bubble carries its own meta row.
    if (row.kind === "assistant-meta") continue;
    if (row.kind === "message" && row.message.role === "user") turnHeaderIndex = -1;
    if (row.kind === "turn-fold") turnHeaderIndex = rows.length;
    const inLiveTurn = liveStart >= 0 && index >= liveStart;
    if (inLiveTurn && isUnreadSteer(row)) {
      // Its own key: once read it is a new row in its place, not this one moved. The list
      // keeps rows by key, and a keyed row jumping up drew both copies, one over the other.
      unreadSteers.push({ ...row, id: `${row.id}:waiting` });
      continue;
    }
    const working = upstreamRows[workingIndex];
    if (index === liveStart && working?.kind === "working") {
      stretchIndex = rows.length;
      turnHeaderIndex = rows.length;
      rows.push({
        kind: "chat-work",
        id: workRowId,
        createdAt: working.createdAt,
        label: resolve(msg("Working for")),
        expanded: stepsOpen,
        compacting: working.compacting === true,
      });
      if (row.kind === "working") continue;
    }
    if (inLiveTurn && row.kind === "working") continue;
    if (inLiveTurn && row.kind === "context-compaction" && row.active) compacting = true;
    if (row.kind === "message" && row.message.role === "assistant") {
      if (isMessageToUser(row)) {
        rows.push(asBubble(row, "to-user"));
      } else if (
        zen ||
        beforeSteer.has(row.message.id) ||
        (inLiveTurn ? isAnswer(row.message) : terminalIds.has(row.message.id))
      ) {
        rows.push(asBubble(row, "answer"));
      } else if (inLiveTurn) {
        if (stepsOpen) rows.push({ ...row, chatStep: true });
      } else {
        rows.push(onRail?.has(row.id) ? { ...row, chatStep: true } : row);
      }
      continue;
    }
    if (inLiveTurn && stretchIndex >= 0 && row.kind === "message" && row.message.role === "user") {
      const stretch = rows[stretchIndex];
      // A stretch with nothing in it (you sent two messages in a row) shows no line at all.
      if (stretch?.kind === "chat-work" && stretchIndex === rows.length - 1) {
        rows.pop();
      } else if (stretch?.kind === "chat-work") {
        rows[stretchIndex] = {
          ...stretch,
          label: resolve(msg("Worked for")),
          duration: stretchDuration(stretch.createdAt, row.message.createdAt, resolve),
        };
      }
      rows.push(row);
      const id = `${workRowId}:${row.message.id}`;
      stepsOpen = isOpen(id);
      stretchIndex = rows.length;
      turnHeaderIndex = rows.length;
      rows.push({
        kind: "chat-work",
        id,
        createdAt: row.message.createdAt,
        label: resolve(msg("Working for")),
        expanded: stepsOpen,
        compacting: false,
      });
      continue;
    }
    // Everything else in a working turn is a step on the unbroken rail; folded, only
    // what needs your eyes stays in view. Notices are their own rows, as upstream shows them.
    if (
      inLiveTurn &&
      !(row.kind === "message" && row.message.role === "user") &&
      !isChatEventRow(row)
    ) {
      if (row.kind !== "context-compaction") {
        if (stepsOpen) {
          rows.push({ ...row, chatStep: true });
          continue;
        }
        const staysInView =
          row.kind === "work"
            ? !row.isExpandedToolGroup && staysBesideLiveSteps(row, input)
            : row.kind !== "thinking" &&
              row.kind !== "work-live" &&
              row.kind !== "work-toggle" &&
              row.kind !== "attempt-fold";
        if (!staysInView) continue;
      }
    }
    if (row.kind === "work" && row.groupedEntries.length === 1) {
      const [entry] = row.groupedEntries;
      if (entry && isChatEventEntry(entry)) {
        // Upstream keeps notices out of the work; under the work line they would read as steps.
        if (turnHeaderIndex >= 0) {
          rows.splice(turnHeaderIndex, 0, { ...row, chat: "event" });
          if (stretchIndex >= turnHeaderIndex) stretchIndex += 1;
          turnHeaderIndex += 1;
        } else {
          rows.push({ ...row, chat: "event" });
        }
        continue;
      }
    }
    // Compacting mid-turn sits among the open steps, so the rail runs through it.
    const compactingOnRail = inLiveTurn && stepsOpen && row.kind === "context-compaction";
    rows.push(onRail?.has(row.id) || compactingOnRail ? { ...row, chatStep: true } : row);
  }

  if (input.isWorking && input.latestRun?.turnEnded !== true) {
    rows.push({
      kind: "chat-typing",
      id: CHAT_TYPING_ROW_ID,
      createdAt: input.activeTurnStartedAt ?? null,
      compacting,
    });
  }
  rows.push(...unreadSteers);
  return rows.map((row, index) => {
    const grouped = groupOwnUserMessage(row, rows[index - 1], rows[index + 1]);
    // The rail's first step starts it; every later step reaches up to meet the one above.
    return grouped.chatStep && !rows[index - 1]?.chatStep
      ? { ...grouped, chatStep: "first" as const }
      : grouped;
  });
}
