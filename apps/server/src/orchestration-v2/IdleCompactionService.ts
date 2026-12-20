import {
  CommandId,
  IDLE_COMPACTION_TEXT,
  MessageId,
  type ProviderThreadId,
  resolveIdleCompaction,
  resolveProjectProviderInstanceEnabled,
  scheduledTaskThreadMode,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { derivePendingBackgroundWork } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { BackgroundCompactions } from "./BackgroundCompactionService.ts";
import { idleCompactionWindow } from "./IdleCompaction.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderTurnControlService from "./ProviderTurnControlService.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

// Personal build: the longest prompt cache Claude reports. Threads whose last run ended
// within it may still be warm after a restart.
const MAX_PROMPT_CACHE_MS = 60 * 60_000;

const compactionMessageId = (threadId: ThreadId, runId: RunId) =>
  MessageId.make(`idle-compact:${threadId}:${runId}`);

/**
 * Sends `/compact` to an idle Claude thread shortly before its prompt cache expires, or right
 * away when its scheduled task fires again after expiry (Codex's cache never expires).
 * Personal build: also as soon as a run ends when its agent asked (`t3_compact_after_turn`);
 * work that ends during the compaction may fold its report into it, so the agent is woken.
 */
export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
  const backgroundCompactions = yield* BackgroundCompactions;
  const turnControl = yield* Effect.serviceOption(
    ProviderTurnControlService.ProviderTurnControlServiceV2,
  );

  /** When the scheduled task that sent this run fires again in the same session, or null. */
  const nextScheduledRunMs = Effect.fn("IdleCompactionService.nextScheduledRunMs")(function* (
    threadId: ThreadId,
    userMessageId: MessageId,
  ) {
    const message = (yield* projections.getMessagesById(threadId, [userMessageId])).get(
      userMessageId,
    );
    if (message?.scheduledTaskId === undefined) return null;
    const task = yield* scheduledTasks.findSettled(message.scheduledTaskId);
    if (
      task === null ||
      !task.enabled ||
      task.threadId !== threadId ||
      scheduledTaskThreadMode(task) !== "continue" ||
      task.nextRunAt === null
    )
      return null;
    const nextRunMs = Date.parse(task.nextRunAt);
    return Number.isFinite(nextRunMs) ? nextRunMs : null;
  });

  // Background tasks still running when each compaction was sent, by thread.
  const compactingWithWork = new Map<
    ThreadId,
    { readonly messageId: MessageId; readonly taskIds: ReadonlySet<string> }
  >();

  const readRecords = (
    threadId: ThreadId,
    runId: RunId,
    activeProviderThreadId: ProviderThreadId | null,
  ) => {
    const activeProviderThreadIds = activeProviderThreadId === null ? [] : [activeProviderThreadId];
    return projections.getThreadRecords(
      threadId,
      [
        "runs",
        "messages",
        "providerThreads",
        "providerTurns",
        "runtimeRequests",
        "turnItems",
        "contextTransfers",
      ],
      {
        messageRunIds: [runId],
        turnItemStatuses: ["pending", "running", "waiting"],
        // The latest run, active runs that hold background work, and rolled-back runs whose
        // items it ignores.
        runStatuses: ["preparing", "starting", "running", "waiting", "rolled_back"],
        includeLatestRun: true,
        // Without an active provider thread there is no session to compact.
        providerThreadIds: activeProviderThreadIds,
        providerTurnThreadIds: activeProviderThreadIds,
        latestProviderTurnUsageOnly: true,
        runtimeRequestStatuses: ["pending"],
        contextTransferStatuses: ["pending"],
      },
    );
  };

  const pendingTaskIds = (records: Effect.Success<ReturnType<typeof readRecords>>) => {
    const latestRun = records.runs.reduce<(typeof records.runs)[number] | undefined>(
      (latest, run) => (latest === undefined || run.ordinal > latest.ordinal ? run : latest),
      undefined,
    );
    return new Set(
      derivePendingBackgroundWork({
        latestRun,
        runs: records.runs,
        providerThreads: records.providerThreads,
        // A delegated child's result arrives later as its own message, so it does not count.
        turnItems: records.turnItems.filter(
          (item) => item.type !== "subagent" || item.origin !== "app_owned",
        ),
        activeProviderThreadId: records.thread.activeProviderThreadId,
      }).map((task) => task.taskId),
    );
  };

  /** After a compaction sent while background work ran, wakes the agent if that work ended. */
  const wakeAfterCompaction = Effect.fn("IdleCompactionService.wakeAfterCompaction")(
    function* (threadId: ThreadId, completedRunId: RunId) {
      const pending = compactingWithWork.get(threadId);
      if (pending === undefined) return;
      const thread = yield* projections.getThread(threadId);
      const records = yield* readRecords(threadId, completedRunId, thread.activeProviderThreadId);
      const compaction = records.runs.find((run) => run.id === completedRunId);
      if (compaction?.userMessageId !== pending.messageId) return;
      compactingWithWork.delete(threadId);
      const stillPending = pendingTaskIds(records);
      const finished = [...pending.taskIds].filter((taskId) => !stillPending.has(taskId));
      // Claude woke the agent itself: a later run is already queued or running.
      const laterRun = records.runs.some(
        (run) => run.ordinal > compaction.ordinal && run.status !== "cancelled",
      );
      if (finished.length === 0 || laterRun) return;
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`server:idle-compact-wake:${threadId}:${completedRunId}`),
        messageId: MessageId.make(`idle-compact-wake:${threadId}:${completedRunId}`),
        threadId,
        text: `Background work finished while this chat was compacting (${finished.join(", ")}). Check its result and carry on.`,
        attachments: [],
        createdBy: "agent",
        creationSource: "server",
        dispatchMode: { type: "start_immediately" },
      });
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("wake after compaction skipped", { threadId, cause }),
        ),
      ),
  );

  const compactWhenDue = Effect.fn("IdleCompactionService.compactWhenDue")(
    function* (
      threadId: ThreadId,
      completedRun: { readonly id: RunId; readonly userMessageId: MessageId | null },
    ) {
      let run = completedRun;
      // Loops after the wait or a retarget: the thread may have moved on.
      while (true) {
        const current = yield* settings.getSettings;
        const thread = yield* projections.getThread(threadId);
        const claudeInstance = Object.hasOwn(current.providerInstances, thread.providerInstanceId)
          ? current.providerInstances[thread.providerInstanceId]?.driver === "claudeAgent"
          : thread.providerInstanceId === "claudeAgent";
        const mode = resolveIdleCompaction(current, thread.providerInstanceId);
        if (
          !claudeInstance ||
          mode === "off" ||
          // Personal build: the chat's own switch.
          thread.autoCompactDisabledAt != null ||
          !resolveProjectProviderInstanceEnabled(
            current,
            thread.projectId,
            thread.providerInstanceId,
          )
        )
          return;
        // Personal build: the agent asked to compact once this run ends (`t3_compact_after_turn`).
        const requested = thread.compactAfterRunId === run.id;
        // A restart re-arm knows only the run id, so it skips the scheduled-task lookup.
        const nextRunMs =
          run.userMessageId === null
            ? null
            : yield* nextScheduledRunMs(threadId, run.userMessageId);
        if (mode !== "beforeCacheExpires" && nextRunMs === null && !requested) return;
        const records = yield* readRecords(threadId, run.id, thread.activeProviderThreadId);
        const recordsMode = resolveIdleCompaction(current, records.thread.providerInstanceId);
        if (
          recordsMode === "off" ||
          (recordsMode !== "beforeCacheExpires" && nextRunMs === null && !requested) ||
          !resolveProjectProviderInstanceEnabled(
            current,
            records.thread.projectId,
            records.thread.providerInstanceId,
          )
        )
          return;
        const latestRun = records.runs
          .filter((run) => run.status !== "cancelled" || run.startedAt !== null)
          .reduce<(typeof records.runs)[number] | undefined>(
            (latest, run) => (latest === undefined || run.ordinal > latest.ordinal ? run : latest),
            undefined,
          );
        // A late update for an earlier run replaced the latest run's timer, so take it over.
        if (latestRun?.status === "completed" && latestRun.id !== run.id) {
          run = latestRun;
          continue;
        }
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        const window = idleCompactionWindow(records, nowMs);
        if (window === null || window.runId !== run.id) return;
        // Personal build: a compaction the agent asked for starts as soon as its turn ends.
        const startMs =
          requested && latestRun?.completedAt
            ? Math.min(DateTime.toEpochMillis(latestRun.completedAt), window.startMs)
            : window.startMs;
        // The next scheduled run would miss the cache, so compact while it is warm.
        const compactNow = nextRunMs !== null && nextRunMs > window.endMs;
        if (!compactNow && recordsMode !== "beforeCacheExpires" && !requested) return;
        if (!compactNow && nowMs < startMs) {
          yield* Effect.sleep(Duration.millis(startMs - nowMs));
          continue;
        }
        // Dispatch treats the run as busy until its turn-end capture commits, and that commit
        // reports the run again, with its checkpoint, before the capture effect settles.
        if (
          !latestRun?.checkpointId &&
          (yield* orchestrator.hasUnsettledCheckpointCapture(threadId))
        )
          return;
        // A copy still being prepared answers this /compact once ready; a second compaction now
        // would discard it. If it is dropped instead, the next pass sends a plain /compact.
        // Past the cache expiry the window closes, so a copy that never settles sends nothing.
        if (records.thread.activeProviderThreadId !== null) {
          const waited = yield* backgroundCompactions
            .settled(records.thread.activeProviderThreadId)
            .pipe(Effect.timeoutOption(Duration.millis(window.endMs - nowMs)));
          if (Option.isNone(waited) || waited.value) continue;
        }
        const messageId = compactionMessageId(threadId, run.id);
        const taskIds = pendingTaskIds(records);
        if (taskIds.size > 0) compactingWithWork.set(threadId, { messageId, taskIds });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          // One compaction per completed run, even across duplicate events.
          commandId: CommandId.make(`server:idle-compact:${threadId}:${run.id}`),
          messageId,
          threadId,
          text: IDLE_COMPACTION_TEXT,
          attachments: [],
          createdBy: "agent",
          creationSource: "server",
          idleCompaction: "beforeCacheExpires",
          dispatchMode: { type: "start_immediately" },
        });
        return;
      }
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) => Effect.logWarning("idle compaction skipped", { threadId, cause })),
      ),
  );

  const start = Effect.fn("IdleCompactionService.start")(function* () {
    // Keyed by thread: a newer completed run replaces the waiting timer.
    const timers = yield* FiberMap.make<ThreadId>();
    // Personal build: a chat's compact limit changed mid-turn reaches its running process now.
    const compactWindows = new Map<ThreadId, number | null>();
    const applyCompactWindow = (threadId: ThreadId, window: number | null) => {
      if (Option.isNone(turnControl)) return Effect.void;
      const known = compactWindows.get(threadId);
      compactWindows.set(threadId, window);
      if (known === window) return Effect.void;
      return turnControl.value.applyAutoCompactWindow({ threadId, autoCompactWindow: window }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("compact limit could not reach the running process", {
            threadId,
            cause,
          }),
        ),
      );
    };
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "run.updated" && event.payload.status === "completed"
          ? wakeAfterCompaction(event.threadId, event.payload.id).pipe(
              Effect.andThen(
                FiberMap.run(timers, event.threadId, compactWhenDue(event.threadId, event.payload)),
              ),
            )
          : event.type === "thread.metadata-updated"
            ? applyCompactWindow(event.threadId, event.payload.autoCompactWindow ?? null)
            : Effect.void,
      ),
    );
    // Personal build: timers live in memory, so re-arm threads whose cache may still be warm.
    const since = DateTime.subtract(yield* DateTime.now, { milliseconds: MAX_PROMPT_CACHE_MS });
    const recent = yield* projections
      .getRecentlyCompletedRuns(since)
      .pipe(
        Effect.catch((cause) =>
          Effect.logWarning("idle compaction restart scan failed", { cause }).pipe(
            Effect.as([] as const),
          ),
        ),
      );
    yield* Effect.forEach(
      recent,
      ({ threadId, runId }) =>
        FiberMap.run(
          timers,
          threadId,
          compactWhenDue(threadId, { id: runId, userMessageId: null }),
          { onlyIfMissing: true },
        ),
      { discard: true },
    );
  });
  return { start };
});
