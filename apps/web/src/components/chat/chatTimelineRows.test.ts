import {
  MessageId,
  ProviderTurnId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ToolCallVisibility } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import { mSource } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { deriveTimelineEntriesFromVisibleTurnItems } from "../../session-logic";
import {
  chatFoldKeysByEntryId,
  type ChatSender,
  type ChatTimelineRowsInput,
} from "./chatTimelineModel";
import { CHAT_TYPING_ROW_ID, deriveChatTimelineRows } from "./chatTimelineRows";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

const threadId = ThreadId.make("thread-chat");
const runA = RunId.make("run-a");
const runB = RunId.make("run-b");
const at = (second: number) =>
  DateTime.makeUnsafe(new Date(Date.UTC(2026, 9, 1, 12, 0, second)).toISOString());
const iso = (second: number) => DateTime.formatIso(at(second));

let ordinal = 0;
const base = (id: string, second: number, runId: RunId | null, end = second) => ({
  id: TurnItemId.make(id),
  threadId,
  runId,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: ProviderTurnId.make(`provider-${runId ?? "none"}`),
  nativeItemRef: null,
  parentItemId: null,
  ordinal: ordinal++,
  status: "completed" as const,
  title: null,
  startedAt: at(second),
  completedAt: at(end),
  updatedAt: at(end),
});

const user = (
  id: string,
  second: number,
  runId: RunId,
  inputIntent: "turn_start" | "steer" | "promoted_queued_to_steer" = "turn_start",
): OrchestrationV2TurnItem => ({
  ...base(id, second, runId),
  type: "user_message",
  messageId: MessageId.make(id),
  createdBy: "user",
  creationSource: "web",
  inputIntent,
  text: `Message ${id}`,
  attachments: [],
});

const assistant = (id: string, second: number, runId: RunId, text = `Reply ${id}`) =>
  ({
    ...base(id, second, runId),
    type: "assistant_message",
    messageId: MessageId.make(id),
    text,
    streaming: false,
  }) satisfies OrchestrationV2TurnItem;

const command = (id: string, second: number, runId: RunId, input = "ls", running = false) =>
  ({
    ...base(id, second, runId),
    ...(running ? { status: "running" as const, completedAt: null } : {}),
    type: "command_execution",
    input,
    output: running ? undefined : "ok",
    exitCode: running ? undefined : 0,
  }) satisfies OrchestrationV2TurnItem;

const thought = (id: string, second: number, runId: RunId) =>
  ({
    ...base(id, second, runId),
    type: "reasoning",
    text: "Checking the order first.",
    streaming: false,
  }) satisfies OrchestrationV2TurnItem;

const messageUser = (id: string, second: number, runId: RunId, message: string) =>
  ({
    ...base(id, second, runId),
    type: "dynamic_tool",
    toolName: "mcp__t3-code__message_user",
    input: { message },
    output: { content: [{ type: "text", text: '{"shown":true}' }] },
  }) satisfies OrchestrationV2TurnItem;

const compaction = (id: string, second: number, runId: RunId, running = false) =>
  ({
    ...base(id, second, runId),
    ...(running ? { status: "running" as const, completedAt: null } : {}),
    type: "compaction",
    driver: null,
  }) satisfies OrchestrationV2TurnItem;

const notification = (id: string, second: number, runId: RunId) =>
  ({
    ...base(id, second, runId),
    type: "notification",
    source: { kind: "command" },
    outcome: "completed",
    summary: "Background command finished",
  }) satisfies OrchestrationV2TurnItem;

const projected = (item: OrchestrationV2TurnItem): OrchestrationV2ProjectedTurnItem => ({
  position: item.ordinal,
  visibility: "local",
  sourceThreadId: threadId,
  sourceItemId: item.id,
  item,
});

const run = (id: RunId, model: string) => ({
  id,
  ordinal: 0,
  providerInstanceId: ProviderInstanceId.make("agent"),
  modelSelection: { instanceId: ProviderInstanceId.make("agent"), model },
});

interface RowOptions {
  readonly working?: RunId;
  /** The provider turn ended while background work keeps the run open. */
  readonly turnEnded?: boolean;
  readonly latest?: { runId: RunId; start: number; end: number; status?: "interrupted" };
  readonly runs?: ChatTimelineRowsInput["runs"];
  readonly unread?: { after: string; before: string };
  readonly expanded?: ReadonlyArray<string>;
  readonly expandedRuns?: ReadonlyArray<RunId>;
  readonly visibility?: ToolCallVisibility;
}

function inputFor(
  items: ReadonlyArray<OrchestrationV2TurnItem>,
  options: RowOptions = {},
): ChatTimelineRowsInput {
  const timelineEntries = deriveTimelineEntriesFromVisibleTurnItems({
    visibleTurnItems: items.map(projected),
    optimisticMessages: [],
  });
  return {
    timelineEntries,
    latestRun: options.working
      ? {
          runId: options.working,
          status: "running",
          startedAt: iso(0),
          completedAt: null,
          ...(options.turnEnded ? { turnEnded: true } : {}),
        }
      : options.latest
        ? {
            runId: options.latest.runId,
            status: options.latest.status ?? "completed",
            startedAt: iso(options.latest.start),
            completedAt: iso(options.latest.end),
          }
        : null,
    runningRunId: options.working ?? null,
    isWorking: options.working !== undefined,
    expandedWorkGroupIds: new Set(options.expanded ?? []),
    expandedRunIds: new Set(options.expandedRuns ?? []),
    ...(options.visibility ? { toolCallVisibility: options.visibility } : {}),
    runs: options.runs,
    unread: options.unread,
    turnDiffSummaries: [],
    supportsConversationRollback: false,
  };
}

const rowsFor = (items: ReadonlyArray<OrchestrationV2TurnItem>, options?: RowOptions) =>
  deriveChatTimelineRows(inputFor(items, options));

/** A compact picture of the rows: ids, plus what each chat row says. */
function shape(rows: ReadonlyArray<MessagesTimelineRow>) {
  return rows.map((row) => {
    const name = (sender: ChatSender | null | undefined) => (sender ? `${sender.model} · ` : "");
    const text = (() => {
      switch (row.kind) {
        case "chat-work":
          return `live: ${name(row.sender)}${row.label}`;
        case "chat-typing":
          return "typing";
        case "turn-fold":
          return `line: ${name(row.sender)}${row.label}`;
        case "chat-name":
          return `name: ${row.sender.model}`;
        case "chat-switch":
          return `switch: ${row.to.model}`;
        case "chat-unread":
          return `unread: ${row.count}`;
        case "chat-note":
          return `note: ${row.text}`;
        case "message":
          return row.chat ? `${row.chat}: ${row.message.text}` : `${row.message.role}: ${row.id}`;
        default:
          return `${row.kind}: ${row.id}`;
      }
    })();
    return row.chatStep ? `  ${text}` : text;
  });
}

describe("deriveChatTimelineRows", () => {
  it("puts a finished turn's work on one line above its message, on a rail when opened", () => {
    const items = [
      user("ask", 0, runA),
      thought("think", 1, runA),
      command("ls", 2, runA),
      assistant("note", 3, runA, "Looking at the config next."),
      command("grep", 4, runA, "grep -r foo"),
      assistant("answer", 9, runA, "All done."),
    ];
    const latest = { runId: runA, start: 0, end: 12 };
    const runs = [run(runA, "opus")];
    expect(shape(rowsFor(items, { latest, runs }))).toEqual([
      "user: ask",
      "line: opus · Worked for 9s",
      "answer: All done.",
    ]);
    const opened = shape(rowsFor(items, { latest, runs, expandedRuns: [runA] }));
    expect(opened.slice(0, 2)).toEqual(["user: ask", "line: opus · Worked for 9s"]);
    expect(opened.at(-1)).toBe("answer: All done.");
    expect(opened).toContain("  assistant: note");
    expect(opened.slice(2, -1).every((row) => row.startsWith("  "))).toBe(true);
  });

  it("shows only the name over a message that took no work", () => {
    const rows = rowsFor([user("ask", 0, runA), assistant("answer", 2, runA, "Yes.")], {
      latest: { runId: runA, start: 0, end: 2 },
      runs: [run(runA, "opus")],
    });
    expect(shape(rows)).toEqual(["user: ask", "name: opus", "answer: Yes."]);
  });

  it("shows a working turn's steps on a rail under its line, open at first, above a typing bubble", () => {
    const items = [
      user("ask", 0, runA),
      command("ls", 1, runA),
      assistant("note", 2, runA, "Checked the folder."),
      command("tests", 3, runA, "vp test run", true),
    ];
    const rows = rowsFor(items, { working: runA });
    expect(shape(rows)).toEqual([
      "user: ask",
      "live: Working for",
      "  work: ls",
      "  assistant: note",
      "  work-live: live-activity-row",
      "typing",
    ]);
    expect(rows.at(-1)?.id).toBe(CHAT_TYPING_ROW_ID);
    const line = rows.find((row) => row.kind === "chat-work")!;
    expect(shape(rowsFor(items, { working: runA, expanded: [line.id] }))).toEqual([
      "user: ask",
      "live: Working for",
      "typing",
    ]);
  });

  it("shows nothing happening once the turn ended, while background work keeps its run open", () => {
    const items = [
      user("ask", 0, runA),
      command("ls", 1, runA),
      assistant("answer", 4, runA, "Started it."),
    ];
    expect(shape(rowsFor(items, { working: runA, turnEnded: true }))).toEqual([
      "user: ask",
      "line: Worked for 4s",
      "answer: Started it.",
    ]);
  });

  it("starts a new working stretch after a steer, ending the one before it", () => {
    const items = [
      user("ask", 0, runA),
      command("build", 1, runA, "make build"),
      user("more", 4, runA, "steer"),
      command("tests", 5, runA, "vp test run", true),
    ];
    expect(shape(rowsFor(items, { working: runA }))).toEqual([
      "user: ask",
      "line: Worked for 4s",
      "user: more",
      "live: Working for",
      "  work-live: live-activity-row",
      "typing",
    ]);
  });

  it("shows no empty working line between two messages you send in a row", () => {
    const items = [
      user("ask", 0, runA),
      command("build", 1, runA, "make build"),
      assistant("explain", 3, runA, "Here is the plain version."),
      user("more", 4, runA, "steer"),
      thought("think", 5, runA),
      user("again", 6, runA, "steer"),
      user("third", 7, runA, "steer"),
      command("tests", 8, runA, "vp test run", true),
    ];
    expect(shape(rowsFor(items, { working: runA }))).toEqual([
      "user: ask",
      "line: Worked for 3s",
      "answer: Here is the plain version.",
      "user: more",
      "line: Worked for 2s",
      "user: again",
      "user: third",
      "live: Working for",
      "  work-live: live-activity-row",
      "typing",
    ]);
  });

  it("keeps the whole running turn on its rail when a job finishes mid-turn", () => {
    const items = [
      user("ask", 0, runA),
      command("ls", 1, runA),
      assistant("n1", 2, runA, "Looking."),
      command("build", 8, runA, "make"),
      notification("done", 9, runA),
      command("next", 10, runA, "make test", true),
    ];
    const rows = shape(rowsFor(items, { working: runA }));
    expect(rows.slice(0, 3)).toEqual(["user: ask", "live: Working for", "  work: ls"]);
    expect(rows.slice(2, -1).every((row) => row.startsWith("  "))).toBe(true);
  });

  it("keeps what the agent said as a step while your steer waits to be read", () => {
    const unread = { ...user("more", 4, runA, "steer"), status: "pending" as const };
    const items = [
      user("ask", 0, runA),
      command("build", 1, runA, "make build"),
      assistant("narrate", 3, runA, "Turning animations on and retrying:"),
      unread,
    ];
    const rows = shape(rowsFor(items, { working: runA }));
    expect(rows).not.toContain("answer: Turning animations on and retrying:");
  });

  it("keeps a steer the agent hasn't read at the bottom, under the typing bubble", () => {
    const unread = { ...user("more", 4, runA, "steer"), status: "pending" as const };
    // The server records a steer as done, then as pending, then as done once it is read.
    for (const steer of [user("more", 4, runA, "steer"), unread]) {
      const items = [user("ask", 0, runA), command("build", 1, runA, "make build"), steer];
      expect(shape(rowsFor(items, { working: runA }))).toEqual([
        "user: ask",
        "live: Working for",
        "  work-live: live-activity-row",
        "typing",
        "user: more:waiting",
      ]);
    }
    const read = { ...unread, status: "completed" as const, updatedAt: at(5) };
    const items = [user("ask", 0, runA), command("build", 1, runA, "make build"), read];
    expect(shape(rowsFor(items, { working: runA })).slice(1)).toEqual([
      "line: Worked for 4s",
      "user: more",
      "live: Working for",
      "  thinking: live-activity-row",
      "typing",
    ]);
  });

  it("keeps the earlier answer an answer while the agent works again on its own", () => {
    const items = [
      user("ask", 0, runA),
      command("ls", 1, runA),
      assistant("answer-a", 4, runA, "Started the job."),
      command("log", 31, runB, "tail log", true),
    ];
    for (const visibility of ["showAll", "zen"] as const) {
      const rows = shape(rowsFor(items, { working: runB, visibility }));
      expect(rows).toContain("answer: Started the job.");
      expect(rows.at(-1)).toBe("typing");
    }
  });

  it("ends the work line at a message sent mid-turn, and starts a new one for the next message", () => {
    const items = [
      user("ask", 0, runA),
      command("ls", 1, runA),
      messageUser("tell", 2, runA, "Found the bug; fixing it now."),
      command("fix", 3, runA, "apply patch", true),
    ];
    expect(shape(rowsFor(items, { working: runA }))).toEqual([
      "user: ask",
      "line: Worked for 2s",
      "to-user: Found the bug; fixing it now.",
      "live: Working for",
      "  work-live: live-activity-row",
      "typing",
    ]);

    const settled = [
      ...items.slice(0, 3),
      command("fix", 3, runA, "apply patch"),
      assistant("answer", 6, runA, "Fixed."),
    ];
    const latest = { runId: runA, start: 0, end: 6 };
    expect(shape(rowsFor(settled, { latest }))).toEqual([
      "user: ask",
      "line: Worked for 2s",
      "to-user: Found the bug; fixing it now.",
      "line: Worked for 4s",
      "answer: Fixed.",
    ]);
    for (const visibility of ["hideAll", "zen"] as const) {
      expect(
        shape(rowsFor(settled, { latest, visibility })).filter((row) => !row.startsWith("line:")),
      ).toEqual(["user: ask", "to-user: Found the bug; fixing it now.", "answer: Fixed."]);
    }
  });

  it("puts steps taken after the last message with the work above it", () => {
    const rows = rowsFor(
      [
        user("ask", 0, runA),
        command("ls", 1, runA),
        assistant("answer", 3, runA, "Here is my recommendation."),
        command("more", 4, runA, "git diff"),
      ],
      { latest: { runId: runA, start: 0, end: 5 } },
    );
    expect(shape(rows)).toEqual([
      "user: ask",
      "line: Worked for 3s",
      "answer: Here is my recommendation.",
    ]);
    expect(rows.at(-1)).toMatchObject({ showAssistantMeta: true, showAssistantCopyButton: true });
  });

  it("shares one line between quiet updates of the same agent, until something ends it", () => {
    const wake = (runId: RunId, second: number, status?: string) => [
      { ...notification(`job-${runId}`, second, runId), handledQuietly: status },
      assistant(`said-${runId}`, second + 1, runId, status ? "Tests passed." : ""),
    ];
    const runC = RunId.make("run-c");
    const runD = RunId.make("run-d");
    const asked = [
      user("ask", 0, runA),
      command("ls", 1, runA),
      assistant("answer", 4, runA, "Waiting on two jobs."),
    ];
    const quiet = [...asked, ...wake(runB, 10, "Tests passed"), ...wake(runC, 20)];
    const latest = { runId: runC, start: 20, end: 21 };
    const runs = [run(runA, "opus"), run(runB, "opus"), run(runC, "opus"), run(runD, "gpt")];
    expect(shape(rowsFor(quiet, { latest, runs }))).toEqual([
      "user: ask",
      "line: opus · Worked for 4s",
      "answer: Waiting on two jobs.",
      "line: opus · Handled 2 updates quietly",
    ]);
    // The agent's own words about it sit with the work.
    const line = RunId.make(`quiet:${runB}`);
    expect(shape(rowsFor(quiet, { latest, runs, expandedRuns: [line] }))).toContain(
      "  note: Tests passed",
    );
    const switched = [...quiet, ...wake(runD, 30, "Fine")];
    expect(
      shape(rowsFor(switched, { latest: { runId: runD, start: 30, end: 31 }, runs })).slice(3),
    ).toEqual([
      "line: opus · Handled 2 updates quietly",
      "switch: gpt",
      "line: gpt · Handled 1 update quietly",
    ]);
  });

  it("keeps a wake's message a message, with its own work above it", () => {
    const items = [
      user("ask", 0, runA),
      assistant("answer", 4, runA, "Waiting on the review."),
      notification("job", 10, runB),
      command("look", 11, runB),
      assistant("news", 15, runB, "The review found a bug."),
    ];
    expect(shape(rowsFor(items, { latest: { runId: runB, start: 10, end: 15 } }))).toEqual([
      "user: ask",
      "answer: Waiting on the review.",
      "line: Worked for 5s",
      "answer: The review found a bug.",
    ]);
    // Until it writes, there may be nothing for you, so nothing types.
    expect(shape(rowsFor(items.slice(0, 4), { working: runB }))).not.toContain("typing");
  });

  it("shows a model switch above the message that used it, once the new model did something", () => {
    const runs = [run(runA, "opus"), run(runB, "gpt")];
    const items = [
      user("ask", 0, runA),
      assistant("answer", 4, runA, "Done."),
      user("next", 10, runB),
    ];
    expect(shape(rowsFor(items, { working: runB, runs }))).not.toContain("switch: gpt");
    const rows = shape(
      rowsFor([...items, command("ls", 11, runB, "ls", true)], { working: runB, runs }),
    );
    expect(rows.indexOf("switch: gpt")).toBe(rows.indexOf("user: next") - 1);
  });

  it("folds everything a stopped turn did, then says you stopped it", () => {
    const stop = {
      ...base("stop", 40, runA),
      type: "run_interrupt_result" as const,
      message: "Stopped by user",
    } as OrchestrationV2TurnItem;
    const items = [
      user("ask", 0, runA),
      thought("think", 1, runA),
      assistant("note", 2, runA, "I'll find the exact line first."),
      command("ls", 3, runA),
    ];
    const latest = { runId: runA, start: 0, end: 40, status: "interrupted" as const };
    expect(shape(rowsFor([...items, stop], { latest }))).toEqual([
      "user: ask",
      "line: Worked for 40s",
      "event: stop",
    ]);
    // Words it was still writing are a message.
    expect(
      shape(rowsFor([...items, assistant("cut", 5, runA, "The line is"), stop], { latest })),
    ).toEqual(["user: ask", "line: Worked for 5s", "answer: The line is", "event: stop"]);
  });

  it("marks where you left off above the first message you haven't seen", () => {
    const items = [
      user("ask", 0, runA),
      command("ls", 1, runA),
      assistant("answer", 4, runA, "Done."),
    ];
    const latest = { runId: runA, start: 0, end: 4 };
    expect(shape(rowsFor(items, { latest, unread: { after: iso(2), before: iso(4) } }))).toEqual([
      "user: ask",
      "unread: 1",
      "line: Worked for 4s",
      "answer: Done.",
    ]);
    expect(
      shape(rowsFor(items, { latest, unread: { after: iso(0), before: iso(2) } })),
    ).not.toContain("unread: 1");
  });

  it("ends the work line at a compaction, live or done, and starts a new one after it", () => {
    const before = [user("ask", 0, runA), command("ls", 1, runA)];
    expect(
      shape(rowsFor([...before, compaction("compact", 2, runA, true)], { working: runA })),
    ).toEqual(["user: ask", "line: Worked for 2s", "context-compaction: compact"]);
    const compacted = [...before, compaction("compact", 2, runA)];
    expect(
      shape(rowsFor([...compacted, command("more", 3, runA, "more", true)], { working: runA })),
    ).toEqual([
      "user: ask",
      "line: Worked for 2s",
      "context-compaction: compact",
      "live: Working for",
      "  work-live: live-activity-row",
      "typing",
    ]);
    const settled = [...compacted, command("more", 3, runA), assistant("answer", 5, runA, "Done.")];
    const latest = { runId: runA, start: 0, end: 5 };
    expect(shape(rowsFor(settled, { latest }))).toEqual([
      "user: ask",
      "line: Worked for 2s",
      "context-compaction: compact",
      "line: Worked for 3s",
      "answer: Done.",
    ]);
  });

  it("finds the work line that hides an entry", () => {
    const items = [
      user("ask", 0, runA),
      command("ls", 1, runA),
      messageUser("tell", 2, runA, "Found it."),
      command("fix", 3, runA),
      assistant("answer", 6, runA, "Fixed."),
    ];
    const rows = rowsFor(items, { latest: { runId: runA, start: 0, end: 6 } });
    const second = rows.filter((row) => row.kind === "turn-fold")[1]!;
    const keys = chatFoldKeysByEntryId(
      inputFor(items, { latest: { runId: runA, start: 0, end: 6 } }),
      mSource,
    );
    expect(`turn-fold:${keys.get("fix")}`).toBe(second.id);
  });
});
