import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import type * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type * as EventSink from "./EventSink.ts";
import type * as ProjectionStore from "./ProjectionStore.ts";

/** Personal build: the last thing an agent does closes its turn, a message or `t3_stay_quiet`. */
export function wroteAfterStayingQuiet(items: ReadonlyArray<OrchestrationV2TurnItem>): boolean {
  const last = items
    .toSorted((a, b) => b.ordinal - a.ordinal)
    .find(
      (item) =>
        (item.type === "assistant_message" && item.text.trim() !== "") ||
        (item.type === "dynamic_tool" && resolveT3McpToolId(item.toolName) === "t3_stay_quiet"),
    );
  return last?.type === "assistant_message";
}

/** Runs before the run settles, so a message it brings back counts as unread and notifies. */
export const showMessageAfterStayingQuiet = Effect.fn("quietRun.showMessageAfterStayingQuiet")(
  function* (input: {
    readonly projectionStore: ProjectionStore.ProjectionStoreV2["Service"];
    readonly eventSink: EventSink.EventSinkV2["Service"];
    readonly idAllocator: IdAllocator.IdAllocatorV2["Service"];
    readonly threadId: ThreadId;
    readonly runId: RunId;
  }) {
    const { projectionStore, threadId, runId } = input;
    const { runs } = yield* projectionStore.getThreadRecords(threadId, ["runs"], {
      runIds: [runId],
    });
    const wakeId = runs[0]?.userMessageId;
    if (wakeId === undefined) return;
    const wake = (yield* projectionStore.getMessagesById(threadId, [wakeId])).get(wakeId);
    if (wake?.handledQuietly === undefined) return;
    const { turnItems } = yield* projectionStore.getThreadRecords(threadId, ["turnItems"], {
      turnItemRunIds: [runId],
    });
    if (!wroteAfterStayingQuiet(turnItems)) return;

    const now = yield* DateTime.now;
    const { handledQuietly: _status, ...message } = wake;
    const notification = turnItems.find((item) => item.type === "notification");
    const event = Effect.fnUntraced(function* () {
      const id = yield* input.idAllocator.allocate.event({ threadId });
      return { id, threadId, runId, occurredAt: now };
    });
    yield* input.eventSink.write({
      events: [
        { ...(yield* event()), type: "message.updated", payload: message },
        ...(notification?.type === "notification"
          ? [
              {
                ...(yield* event()),
                type: "turn-item.updated" as const,
                payload: { ...notification, handledQuietly: undefined, updatedAt: now },
              },
            ]
          : []),
      ],
    });
  },
  (effect, { runId }) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to show a message written after staying quiet.", {
          runId,
          cause,
        }),
      ),
    ),
);
