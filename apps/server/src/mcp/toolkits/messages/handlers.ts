import { isCompactionCommandMessage } from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { resolveIdleCompaction } from "@t3tools/contracts/settings";
import { COMPACTION_SUGGESTION_MIN_TOKENS } from "@t3tools/shared/claudeCompaction";
import * as Effect from "effect/Effect";

import { visibleThreadPullRequests } from "../../../sourceControl/threadPullRequests.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { dispatchFailure, newCommandId, readThread, unavailable } from "../../threadAccess.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import { MessagesToolkit } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const OPEN_RUN_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
]);

// Personal build: Needs you, compacting after the turn, and staying quiet.
export const layer = McpToolAccess.toLayer(MessagesToolkit, {
  t3_needs_you: McpToolAccess.writesThreads(
    (input) => [input.threadId],
    (input) =>
      Effect.gen(function* () {
        const { threads, projection } = yield* readThread(input.threadId);
        const thread = projection.thread;
        if (input.action === "clear") {
          yield* threads
            .dispatch({
              type: "thread.waiting-on-you.set",
              commandId: yield* newCommandId(),
              threadId: thread.id,
              waitingOnYou: null,
            })
            .pipe(Effect.mapError(dispatchFailure));
          return { waitingOnYou: null };
        }
        if (input.kind === undefined || input.reason === undefined) {
          return yield* invalid("set needs `kind` and `reason`.");
        }
        if (input.guardPullRequest === true && input.pullRequest === undefined) {
          return yield* invalid("`guardPullRequest` needs `pullRequest`.");
        }
        const linked =
          input.pullRequest === undefined
            ? undefined
            : visibleThreadPullRequests(thread.pullRequests ?? []).find(
                (link) => link.number === input.pullRequest,
              );
        if (input.pullRequest !== undefined && linked === undefined) {
          return yield* invalid(
            `PR #${input.pullRequest} is not linked to this thread. Link it with link_pull_request first.`,
          );
        }
        const waitingOnYou = {
          kind: input.kind,
          reason: input.reason,
          ...(linked === undefined
            ? {}
            : {
                pullRequest: {
                  host: linked.host,
                  repository: linked.repository,
                  number: linked.number,
                },
              }),
          ...(input.guardPullRequest === undefined
            ? {}
            : { guardPullRequest: input.guardPullRequest }),
        };
        yield* threads
          .dispatch({
            type: "thread.waiting-on-you.set",
            commandId: yield* newCommandId(),
            threadId: thread.id,
            waitingOnYou,
          })
          .pipe(Effect.mapError(dispatchFailure));
        return { waitingOnYou };
      }),
  ),
  t3_compact_after_turn: McpToolAccess.writesThreads(
    () => [undefined],
    (input) =>
      Effect.gen(function* () {
        const { threads, projection } = yield* readThread(undefined, [
          "runs",
          "messages",
          "providerThreads",
          "providerTurns",
        ]);
        const thread = projection.thread;
        const setAfterRun = (afterRunId: (typeof projection.runs)[number]["id"] | null) =>
          newCommandId().pipe(
            Effect.flatMap((commandId) =>
              threads.dispatch({
                type: "thread.auto-compact.set",
                commandId,
                threadId: thread.id,
                afterRunId,
              }),
            ),
            Effect.mapError(dispatchFailure),
          );
        if (input.cancel === true) {
          yield* setAfterRun(null);
          return { scheduled: false };
        }
        const activeRun = projection.runs.find(
          (run) =>
            run.status === "preparing" || run.status === "starting" || run.status === "running",
        );
        if (activeRun === undefined) return yield* invalid("Call it during a turn.");
        const message = projection.messages.find((entry) => entry.id === activeRun.userMessageId);
        if (message !== undefined && isCompactionCommandMessage(message)) {
          return yield* invalid("This turn is already a compaction.");
        }
        const providerThread = projection.providerThreads.find(
          (entry) => entry.id === thread.activeProviderThreadId,
        );
        if (providerThread?.driver !== "claudeAgent") {
          return { scheduled: false, reason: "Only Claude threads can be compacted this way." };
        }
        if (thread.autoCompactDisabledAt != null) {
          return {
            scheduled: false,
            reason: "The user switched auto-compact off for this thread.",
          };
        }
        const settings = yield* ServerSettings.ServerSettingsService;
        const current = yield* settings.getSettings.pipe(Effect.mapError(() => unavailable()));
        if (resolveIdleCompaction(current, thread.providerInstanceId) === "off") {
          return { scheduled: false, reason: "The user switched compaction off in Settings." };
        }
        const usedTokens = projection.providerTurns
          .filter((turn) => turn.providerThreadId === thread.activeProviderThreadId)
          .flatMap((turn) => (turn.tokenUsage === undefined ? [] : [turn.tokenUsage]))
          .toSorted(
            (left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt),
          )[0]?.usedTokens;
        if ((usedTokens ?? 0) < COMPACTION_SUGGESTION_MIN_TOKENS) {
          return { scheduled: false, reason: "This thread is under 200,000 tokens; no need." };
        }
        yield* setAfterRun(activeRun.id);
        return { scheduled: true };
      }),
  ),
  t3_stay_quiet: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { threads, projection } = yield* readThread(undefined, ["runs"]);
      const open = projection.runs
        .filter((candidate) => OPEN_RUN_STATUSES.has(candidate.status))
        .toSorted((left, right) => left.ordinal - right.ordinal);
      let run = open[0];
      if (run?.activeAttemptId != null && open.length > 1) {
        // Claude starts on an update as soon as its last turn ends, while T3 is still closing that
        // turn. This call then comes from the update's run, which is next in line.
        const { projection: records } = yield* readThread(undefined, ["providerTurns"], {
          providerTurnAttemptIds: [run.activeAttemptId],
        });
        const [turn] = records.providerTurns.toSorted(
          (left, right) => right.ordinal - left.ordinal,
        );
        if (turn?.status === "completed") run = open[1];
      }
      if (run === undefined) return yield* invalid("Call it during a turn.");
      const messages = yield* threads
        .getMessagesById(projection.thread.id, [run.userMessageId])
        .pipe(Effect.mapError(() => unavailable()));
      const wake = messages.get(run.userMessageId);
      if (wake?.notification === undefined && wake?.delegatedCompletion === undefined) {
        return {
          quiet: false,
          reason:
            "The user started this turn, so nothing was recorded. Write that to them as a normal message and end your turn; you'll be woken when background work reports back.",
        };
      }
      // A second call in the same turn says less about what came in than the first.
      if (wake.handledQuietly === undefined) {
        yield* threads
          .dispatch({
            type: "run.handled-quietly.set",
            commandId: yield* newCommandId(),
            threadId: projection.thread.id,
            runId: run.id,
            status: input.message,
          })
          .pipe(Effect.mapError(dispatchFailure));
      }
      return {
        quiet: true,
        next: "Your turn is over. Write nothing more; you'll be woken when more comes in.",
      };
    }),
  ),
});
