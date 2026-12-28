// Personal build: the chat-style conversation. Everything in it is one of four things: a message,
// the work behind the message under it, something that happened to the chat (centered), or what is
// going on right now (at the end, gone when it is over). chatTimelineModel.ts decides which; this
// lays them out over upstream's rows, so its grouping and "Tool calls in chat" setting apply.
import type { RunAttemptId, RunId } from "@t3tools/contracts/baseSchemas";
import { formatWholeSecondsDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { msg, mSource, part, plural } from "gt-react";

import { type MessageResolver } from "../../i18n/messages";
import {
  attachedWorkEntry,
  chatStepKind,
  deriveChatModel,
  isWorktreeMoveNote,
  quietStatusOf,
  type ChatRun,
  type ChatSender,
  type ChatSlot,
  type ChatStepKind,
  type ChatStretch,
  type ChatTimelineRowsInput,
} from "./chatTimelineModel";
import {
  deriveMessagesTimelineRows,
  groupOwnUserMessage,
  timelineRowHistoryEndOrdinal,
  type MessagesTimelineRow,
} from "./MessagesTimeline.logic";

export { type ChatTimelineRowsInput } from "./chatTimelineModel";

type Row = MessagesTimelineRow;
type MessageRow = Extract<Row, { kind: "message" }>;

export const CHAT_TYPING_ROW_ID = "chat-typing-row";
const CHAT_UNREAD_ROW_ID = "chat-unread-row";

/** The rows upstream drew for one slot. */
interface SlotRows {
  readonly rows: Row[];
  /** Rows that follow the slot whatever happens to its work, such as a worktree's setup card. */
  readonly after: Row[];
  agents: Extract<Row, { kind: "turn-fold" }>["agents"];
}

/** The entry a row starts at: upstream derives its ids from it. */
function rowEntryId(row: Row): string {
  if (row.kind === "work-live") return row.groupId.replace(/^work-group:/u, "");
  return row.id
    .replace(/^(?:work-toggle|work-live):/u, "")
    .replace(/^work-group:(.*):(?:details|viewed-images)$/u, "$1");
}

function withAttachedWakes(row: Row): Row {
  if (row.kind !== "work") return row;
  const groupedEntries = row.groupedEntries.map(attachedWorkEntry);
  return groupedEntries.every((entry, index) => entry === row.groupedEntries[index])
    ? row
    : { ...row, groupedEntries };
}

function rowStepKind(
  row: Row,
  entryKind: ChatStepKind | undefined,
  summarizedIds: ReadonlySet<string>,
): ChatStepKind {
  switch (row.kind) {
    case "event": {
      if (summarizedIds.has(row.id)) return "step";
      const { item } = row.projectedItem;
      // Upstream keeps a small batch of agents in view while any of them runs.
      if (item.type === "subagent" && entryKind === "step") {
        const agents = row.subagents ?? [row.projectedItem];
        const running = agents.some(
          (agent) =>
            agent.item.type === "subagent" &&
            (agent.item.status === "running" ||
              agent.item.status === "pending" ||
              agent.item.status === "waiting" ||
              agent.item.status === "failed"),
        );
        return running && agents.length <= 3 ? "stays" : "step";
      }
      return entryKind ?? "card";
    }
    case "work":
      return row.isExpandedToolGroup || summarizedIds.has(row.id) ? "step" : (entryKind ?? "step");
    case "message":
    case "thinking":
    case "work-live":
    case "work-toggle":
    case "viewed-images":
      return "step";
    default:
      return "card";
  }
}

function stretchDuration(stretch: ChatStretch, resolve: MessageResolver): string | null {
  const ms = Date.parse(stretch.endedAt) - Date.parse(stretch.startedAt);
  return Number.isFinite(ms) ? formatWholeSecondsDuration(Math.max(0, ms), resolve) : null;
}

function workLabel(stretch: ChatStretch, resolve: MessageResolver): string {
  const count = stretch.quietUpdates;
  if (count > 0) {
    return resolve(
      msg`${plural(
        { count },
        {
          one: part`Handled ${{ count }} update quietly`,
          other: part`Handled ${{ count }} updates quietly`,
        },
      )}`,
    );
  }
  const duration = stretchDuration(stretch, resolve);
  return duration ? resolve(msg`Worked for ${{ duration }}`) : resolve(msg("Worked"));
}

function asBubble(row: MessageRow, chat: "answer" | "to-user"): Row {
  return {
    ...row,
    chat,
    showAssistantMeta: true,
    showAssistantCopyButton: true,
    assistantCopyStreaming: row.message.streaming,
  };
}

function isQuietTool(row: Row): boolean {
  if (row.kind !== "work" || row.groupedEntries.length !== 1) return false;
  const item = row.groupedEntries[0]?.projectedItem?.item;
  return item?.type === "dynamic_tool" && resolveT3McpToolId(item.toolName) === "t3_stay_quiet";
}

function ranSomething(run: ChatRun, slots: ReadonlyArray<ChatSlot>, input: ChatTimelineRowsInput) {
  return slots.some(
    (slot) =>
      slot.run === run &&
      (slot.kind === "bubble" ||
        (slot.kind === "stretch" &&
          slot.entries.some((entry) => {
            if (entry.kind === "message") return entry.message.role === "assistant";
            const kind = chatStepKind(entry, input);
            return kind !== "hidden";
          }))),
  );
}

export function deriveChatTimelineRows(
  input: ChatTimelineRowsInput,
  resolve: MessageResolver = mSource,
): Row[] {
  const model = deriveChatModel(input, resolve);
  const { slots } = model;
  // Upstream lays out every step, and pushStretch folds them: its own folds are per run, not per
  // stretch of work.
  const expandedRunIds = new Set<RunId>();
  const expandedAttemptIds = new Set<RunAttemptId>();
  const slotByEntryId = new Map<string, number>();
  const slotByFoldKey = new Map<string, number>();
  for (const [index, slot] of slots.entries()) {
    expandedRunIds.add(slot.run.key as RunId);
    if (slot.kind !== "stretch") {
      slotByEntryId.set(slot.entry.id, index);
      if (slot.kind === "user") {
        expandedRunIds.add(`${slot.run.key}:steer:${slot.entry.id}` as RunId);
      }
      continue;
    }
    for (const entry of slot.entries) {
      slotByEntryId.set(entry.id, index);
      if (entry.attempt?.status === "superseded") expandedAttemptIds.add(entry.attempt.id);
    }
    if (!slotByFoldKey.has(slot.run.key)) slotByFoldKey.set(slot.run.key, index);
    slotByFoldKey.set(slot.key, index);
  }

  // Upstream leaves the live step alone only for a steer it knows is waiting. The server first
  // records one as done, so mark every unread steer, and hand the row its own value back below.
  const sentOptimistic = new Map<string, boolean | undefined>();
  const timelineEntries = model.entries.map((entry) => {
    if (entry.kind !== "message" || !model.unreadSteers.has(entry.id)) return entry;
    sentOptimistic.set(entry.id, entry.optimistic);
    return { ...entry, optimistic: true };
  });
  const upstreamRows = deriveMessagesTimelineRows(
    {
      ...input,
      timelineEntries,
      expandedRunIds,
      expandedAttemptIds,
    },
    resolve,
  );

  const bySlot: SlotRows[] = slots.map(() => ({
    rows: [],
    after: [],
    agents: undefined,
  }));
  const liveSlot = slots.findLastIndex((slot) => slot.kind === "stretch" && slot.live);
  const summarizedIds = new Set(
    upstreamRows.flatMap((row) =>
      row.kind === "event" && row.resourceSummary ? [row.id.replace(/^summary:/u, "")] : [],
    ),
  );
  const leading: Row[] = [];
  const unreadSteers: Row[] = [];
  let current = -1;
  for (const row of upstreamRows) {
    switch (row.kind) {
      // The bubble carries its own meta row.
      case "assistant-meta":
        continue;
      case "working": {
        // Compacting holds the turn back, so it is an event, not the agent's work.
        if (!row.compacting) continue;
        bySlot.at(-1)?.rows.push({
          kind: "context-compaction",
          id: "chat-compacting-row",
          createdAt: row.createdAt ?? input.activeTurnStartedAt ?? new Date(0).toISOString(),
          label: resolve(msg("Compacting context")),
          tokenCounts: null,
          active: true,
        });
        continue;
      }
      case "attempt-fold":
        continue;
      case "turn-fold": {
        const folded = bySlot[slotByFoldKey.get(row.runId) ?? current];
        if (folded) folded.agents = row.agents;
        continue;
      }
    }
    if (row.kind === "message" && model.unreadSteers.has(row.id)) {
      // Its own key: once read it is a new row in its place, not this one moved. The list
      // keeps rows by key, and a keyed row jumping up drew both copies, one over the other.
      unreadSteers.push({
        ...row,
        id: `${row.id}:waiting`,
        optimistic: sentOptimistic.get(row.id),
        unreadSteer: true,
      });
      continue;
    }
    const ownSlot =
      row.kind === "thinking" && liveSlot >= 0
        ? liveSlot
        : row.kind === "context-compaction" && row.id.startsWith("compaction:")
          ? slots.findLastIndex(
              (slot) =>
                slot.kind === "event" && slot.run.key === row.id.slice("compaction:".length),
            )
          : slotByEntryId.get(rowEntryId(row));
    if (ownSlot === undefined || ownSlot < 0) {
      (bySlot[current]?.after ?? leading).push(row);
      continue;
    }
    current = ownSlot;
    bySlot[ownSlot]!.rows.push(withAttachedWakes(row));
  }

  const rows: Row[] = [...leading];
  const seenRuns = new Set<ChatRun>();
  const unreadBubbles = unreadBubbleSlots(slots, input);
  let sender: ChatSender | null = null;
  // The agent already named above the next bubble, with nothing in between.
  let named = false;

  const pushUnread = (index: number) => {
    if (unreadBubbles[0] !== index) return;
    rows.push({
      kind: "chat-unread",
      id: CHAT_UNREAD_ROW_ID,
      createdAt: input.unread?.after ?? "",
      count: unreadBubbles.length,
    });
    named = false;
  };

  for (const [index, slot] of slots.entries()) {
    const { run } = slot;
    const drawn = bySlot[index]!;
    if (!seenRuns.has(run)) {
      seenRuns.add(run);
      named = false;
      const next = run.sender;
      // A new model shows once it has done something, above your message that asked it to.
      if (next !== null && ranSomething(run, slots, input)) {
        const handoff = run.entries.some(
          (entry) => entry.kind === "event" && entry.projectedItem.item.type === "handoff",
        );
        const changed: boolean =
          sender !== null && (sender.instanceId !== next.instanceId || sender.model !== next.model);
        if (changed || run.modelSwitch || (handoff && sender === null)) {
          rows.push({
            kind: "chat-switch",
            id: `chat-switch:${run.key}`,
            createdAt: run.entries[0]?.createdAt ?? "",
            to: next,
            modelSwitch: changed ? undefined : run.modelSwitch,
          });
        }
        sender = next;
      }
    }
    const runSender = run.sender ?? (run.live ? (input.nextSender ?? null) : null);

    if (slot.kind === "user") {
      named = false;
      if (isWorktreeMoveNote(slot.entry.message)) {
        rows.push({
          kind: "chat-moved",
          id: `chat-moved:${slot.entry.id}`,
          createdAt: slot.entry.createdAt,
        });
      } else {
        rows.push(...drawn.rows);
      }
      rows.push(...drawn.after);
      continue;
    }

    if (slot.kind === "event") {
      named = false;
      rows.push(
        ...drawn.rows.map((row) => (row.kind === "event" ? { ...row, sender: runSender } : row)),
        ...drawn.after,
      );
      continue;
    }

    if (slot.kind === "bubble") {
      const row = drawn.rows[0];
      if (row?.kind !== "message") continue;
      if (slots[index - 1]?.kind !== "stretch") pushUnread(index);
      if (!named && runSender !== null) {
        rows.push({
          kind: "chat-name",
          id: `chat-name:${slot.entry.id}`,
          createdAt: slot.entry.createdAt,
          sender: runSender,
        });
      }
      rows.push(asBubble(row, slot.chat), ...drawn.after);
      named = drawn.after.length === 0;
      continue;
    }

    if (slots[index + 1]?.kind === "bubble") pushUnread(index + 1);
    named = pushStretch(rows, {
      slot,
      drawn,
      input,
      resolve,
      sender: runSender,
      summarizedIds,
      note: moveNoteBefore(slots, index),
      wroteAbove: named,
    });
    rows.push(...drawn.after);
  }

  const live = slots[liveSlot];
  // A wake may have nothing for you, so only a turn you are waiting on types.
  if (live && !(live.run.wake && !live.run.hasUserMessage)) {
    rows.push({
      kind: "chat-typing",
      id: CHAT_TYPING_ROW_ID,
      createdAt: input.activeTurnStartedAt ?? null,
    });
  }
  rows.push(...unreadSteers);
  return rows.map((row, index) => {
    const grouped = groupOwnUserMessage(row, rows[index - 1], rows[index + 1]);
    // The rail's first step starts it; every later step reaches up to meet the one above.
    if (grouped.chatStep) {
      return rows[index - 1]?.chatStep ? grouped : { ...grouped, chatStep: "first" as const };
    }
    const chatGap = gapAbove(grouped, rows[index - 1]);
    return chatGap === undefined ? grouped : { ...grouped, chatGap };
  });
}

/**
 * A work line and its steps hug the message under them. Anything else that follows starts over,
 * so it gets the room a message leaves below itself.
 */
function gapAbove(row: Row, above: Row | undefined): "small" | "large" | undefined {
  const line =
    above?.kind === "turn-fold" || above?.kind === "chat-work" || above?.kind === "chat-name";
  if (!line && !above?.chatStep) return undefined;
  const belongsToLine =
    (row.kind === "message" && row.message.role === "assistant") || row.kind === "chat-typing";
  if (belongsToLine) return line ? undefined : "small";
  const card =
    row.kind === "html-render" ||
    row.kind === "home-widget" ||
    row.kind === "mcp-app" ||
    row.kind === "proposed-plan" ||
    (row.kind === "event" && row.projectedItem.item.type === "subagent");
  return card ? "small" : "large";
}

function moveNoteBefore(slots: ReadonlyArray<ChatSlot>, index: number): Row | null {
  const above = slots[index - 1];
  if (above?.kind !== "user" || !isWorktreeMoveNote(above.entry.message)) return null;
  return {
    kind: "chat-note",
    id: `chat-note:${above.entry.id}`,
    createdAt: above.entry.createdAt,
    text: above.entry.message.text,
    chatStep: true,
  };
}

/** Messages that finished while you were away: after your last visit, before you opened the chat. */
function unreadBubbleSlots(slots: ReadonlyArray<ChatSlot>, input: ChatTimelineRowsInput) {
  const { unread, latestRun } = input;
  if (!unread) return [];
  return slots.flatMap((slot, index) => {
    if (slot.kind !== "bubble") return [];
    const { message } = slot.entry;
    // The list marks a chat unread by when its run finished, which can trail its last words.
    const finishedAt =
      latestRun?.runId === slot.run.runId &&
      latestRun.completedAt !== null &&
      !slots.slice(index + 1).some((later) => later.kind === "bubble")
        ? latestRun.completedAt
        : message.updatedAt;
    return finishedAt > unread.after && message.updatedAt <= unread.before ? [index] : [];
  });
}

/** Lays out one stretch of work. Returns whether it named the agent for a bubble right below. */
function pushStretch(
  rows: Row[],
  context: {
    readonly slot: ChatStretch;
    readonly drawn: SlotRows;
    readonly input: ChatTimelineRowsInput;
    readonly resolve: MessageResolver;
    readonly sender: ChatSender | null;
    readonly summarizedIds: ReadonlySet<string>;
    readonly note: Row | null;
    readonly wroteAbove: boolean;
  },
): boolean {
  const { slot, drawn, input, resolve, sender } = context;
  const entryKinds = new Map(
    slot.entries.map((entry) => [entry.id, chatStepKind(entry, input)] as const),
  );
  const parts: Array<{ readonly row: Row; readonly kind: ChatStepKind }> = [];
  if (context.note) parts.push({ row: context.note, kind: "step" });
  for (const row of drawn.rows) {
    if (slot.run.quiet && isQuietTool(row)) continue;
    const kind = rowStepKind(row, entryKinds.get(rowEntryId(row)), context.summarizedIds);
    if (kind === "hidden") continue;
    parts.push({ row, kind });
    const status = slot.run.quiet ? quietStatus(row) : null;
    if (status !== null) {
      parts.push({
        row: {
          kind: "chat-note",
          id: `chat-note:${row.id}`,
          createdAt: row.createdAt ?? slot.startedAt,
          text: status,
        },
        kind: "step",
      });
    }
  }
  const steps = parts.filter((item) => item.kind === "step");
  const deferredWorkItemIds = slot.entries.flatMap((entry) =>
    entry.kind === "work" && entry.entry.projectedItem?.item.deferredWork
      ? [String(entry.entry.projectedItem.sourceItemId)]
      : [],
  );
  const hasWork = steps.length > 0 || deferredWorkItemIds.length > 0;
  const showsHeader = slot.live || hasWork;

  const headerId = slot.live ? `chat-work:${slot.key}` : `turn-fold:${slot.key}`;
  const expanded =
    showsHeader &&
    (slot.live
      ? !(input.expandedWorkGroupIds?.has(headerId) ?? false)
      : (input.expandedRunIds?.has(slot.key as RunId) ?? false));
  const header = (): Row =>
    slot.live
      ? {
          kind: "chat-work",
          id: headerId,
          createdAt: slot.startedAt,
          label: resolve(msg("Working for")),
          expanded,
          sender,
          empty: !hasWork,
        }
      : {
          kind: "turn-fold",
          id: headerId,
          createdAt: slot.startedAt,
          runId: slot.key as RunId,
          ...(slot.run.runId === null ? {} : { foldsRunId: slot.run.runId }),
          label: workLabel(slot, resolve),
          expanded,
          sender,
          agents: drawn.agents,
          ...(deferredWorkItemIds.length > 0 ? { deferredWorkItemIds } : {}),
          historyEndOrdinal: expanded ? undefined : lastOrdinal(steps.map((step) => step.row)),
        };

  if (showsHeader) rows.push(header());
  for (const { row, kind } of parts) {
    if (!expanded) {
      if (kind !== "step") rows.push(row);
    } else {
      rows.push(slot.live || kind !== "card" ? { ...row, chatStep: true as const } : row);
    }
  }
  return showsHeader || (context.wroteAbove && parts.length === 0);
}

function quietStatus(row: Row): string | null {
  if (row.kind !== "work") return null;
  for (const entry of row.groupedEntries) {
    const status = quietStatusOf(entry);
    if (status !== null) return status;
  }
  return null;
}

function lastOrdinal(rows: ReadonlyArray<Row>): number | undefined {
  return rows.reduce<number | undefined>((last, row) => {
    const ordinal = timelineRowHistoryEndOrdinal(row);
    return ordinal === undefined || (last !== undefined && last > ordinal) ? last : ordinal;
  }, undefined);
}
