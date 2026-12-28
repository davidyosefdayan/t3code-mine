import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  isListedThreadLineage,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  resolveClaudeAutoCompactWindow,
  resolveIdleCompaction,
  type IdleCompactionMode,
} from "@t3tools/contracts/settings";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { UsageRow } from "./ThreadDetailsUsage";

type Projection = OrchestrationV2ThreadProjection;
type CompactionRecords = {
  readonly thread: Omit<Projection["thread"], "updatedAt" | "lastVisitedAt">;
  readonly runs: Projection["runs"];
  readonly providerThreads: Projection["providerThreads"];
  readonly providerTurns: Projection["providerTurns"];
};

const ACTIVE_RUN_STATUSES = new Set(["preparing", "starting", "running", "waiting"]);

/** Unavailable unless the chat is a listed Claude session T3 can compact. */
function compactionStatus({ thread, runs, providerThreads }: CompactionRecords) {
  if (thread.deletedAt !== null || thread.archivedAt !== null) return "unavailable";
  if (!isListedThreadLineage(thread.lineage)) return "unavailable";
  const providerThread = providerThreads.find(
    (candidate) => candidate.id === thread.activeProviderThreadId,
  );
  if (
    providerThread?.driver !== "claudeAgent" ||
    providerThread.providerInstanceId !== thread.providerInstanceId
  )
    return "unavailable";
  if (thread.autoCompactDisabledAt != null) return "off";
  return runs.some((run) => ACTIVE_RUN_STATUSES.has(run.status)) ? "working" : "idle";
}

/** Personal build: what idle compaction will do with this chat. */
export interface ThreadDetailsAutoCompact {
  readonly status: ReturnType<typeof compactionStatus>;
  readonly mode: IdleCompactionMode;
  /** When the prompt cache expires, and its lifetime, for the Cache bar. */
  readonly cacheEndMs: number | null;
  readonly cacheTtlMs: number | null;
  readonly onEnabledChange: (enabled: boolean) => void;
  /** This chat's compact limit in tokens; null follows the provider setting. */
  readonly window: number | null;
  /** The provider's "Auto-compact after", or null for Claude's default. */
  readonly defaultWindow: number | null;
  readonly onWindowChange: (window: number | null) => void;
}

/** Personal build: the compaction rows' state and actions for the open chat. */
export function useThreadAutoCompact(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly projection: CompactionRecords | null;
  readonly settings: Parameters<typeof resolveIdleCompaction>[0];
  readonly providerInstanceId: ProviderInstanceId;
}): ThreadDetailsAutoCompact | undefined {
  const gt = useGT();
  const runSetAutoCompact = useOrchestrationCommand(threadEnvironment.setAutoCompact);
  const { environmentId, threadId, projection, settings, providerInstanceId } = input;
  if (projection === null || threadId === null) return undefined;
  // A server without this personal-build command rejects it; say so instead of ignoring the choice.
  const setAutoCompact = async (change: { enabled: boolean } | { window: number | null }) => {
    const result = await runSetAutoCompact({ environmentId, input: { threadId, ...change } });
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: gt`Couldn't change compaction for this chat`,
      description: error instanceof Error ? error.message : undefined,
    });
  };
  const usage = projection.providerTurns
    .filter((turn) => turn.providerThreadId === projection.thread.activeProviderThreadId)
    .flatMap((turn) => (turn.tokenUsage === undefined ? [] : [turn.tokenUsage]))
    .toSorted((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))[0];
  const cacheEnd = Date.parse(usage?.promptCacheExpiresAt ?? "");
  return {
    status: compactionStatus(projection),
    mode: resolveIdleCompaction(settings, providerInstanceId),
    cacheEndMs: Number.isFinite(cacheEnd) ? cacheEnd : null,
    cacheTtlMs: usage?.promptCacheTtlMs ?? null,
    onEnabledChange: (enabled) => void setAutoCompact({ enabled }),
    window: projection.thread.autoCompactWindow ?? null,
    defaultWindow: resolveClaudeAutoCompactWindow(settings, providerInstanceId),
    onWindowChange: (window) => void setAutoCompact({ window }),
  };
}

const COMPACT_WINDOW_CHOICES = [600_000, 800_000, 1_000_000];

/**
 * Personal build: compaction rows under the card's context bar. Where this chat compacts, Compact now, the prompt
 * cache's countdown, and whether the chat compacts before the cache is lost.
 */
export function ThreadDetailsCompaction({
  autoCompact,
  maxTokens,
  onCompact,
}: {
  readonly autoCompact: ThreadDetailsAutoCompact;
  readonly maxTokens: number | null;
  /** Omitted where the thread can't compact now. */
  readonly onCompact: (() => void) | undefined;
}) {
  const gt = useGT();
  if (autoCompact.status === "unavailable") return null;
  return (
    // Continues the Context window section above it, so its rows read as one group.
    <div className="-mt-2.5 px-2 pb-2.5">
      <div className="flex items-center justify-between gap-1 pr-2.5 [contain:inline-size]">
        <CompactWindowRow autoCompact={autoCompact} maxTokens={maxTokens} />
        <Button
          size="xs"
          variant="outline"
          className="shrink-0"
          disabled={onCompact === undefined}
          onClick={onCompact}
        >
          {gt`Compact now`}
        </Button>
      </div>
      <CacheRows autoCompact={autoCompact} />
    </div>
  );
}

function CacheRows({ autoCompact }: { readonly autoCompact: ThreadDetailsAutoCompact }) {
  const gt = useGT();
  const { status, cacheEndMs, cacheTtlMs, mode } = autoCompact;
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const cacheLeftMs = cacheEndMs === null ? null : cacheEndMs - now;
  const cache =
    status === "working"
      ? { fill: null, value: gt`Active` }
      : cacheLeftMs === null
        ? { fill: null, value: gt`Unknown` }
        : cacheLeftMs > 0
          ? {
              fill:
                cacheTtlMs !== null && cacheTtlMs > 0
                  ? Math.round(Math.min(100, (cacheLeftMs / cacheTtlMs) * 100))
                  : null,
              value: gt`${{ duration: formatDuration(cacheLeftMs) }} left`,
            }
          : { fill: 0, value: gt`Expired` };
  return (
    <div className="pt-2">
      <div className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 text-xs">
        <UsageRow
          label={gt`Cache`}
          fill={cache.fill}
          tone={null}
          muted
          value={cache.value}
          tooltip={
            <span className="text-foreground">
              {status === "working"
                ? gt`While the agent works, each step keeps the cache from expiring.`
                : gt`Replies are cheaper and faster while the cache lasts.`}
            </span>
          }
        />
      </div>
      <label className="flex h-6 cursor-pointer items-center justify-between gap-1.5 px-2.5 text-xs text-muted-foreground select-none">
        <span className="truncate">
          {mode === "onReturn" ? gt`Compact when you return` : gt`Compact before cache expires`}
        </span>
        <Switch
          size="sm"
          disabled={mode === "off"}
          checked={mode !== "off" && status !== "off"}
          onCheckedChange={(checked) => autoCompact.onEnabledChange(checked)}
        />
      </label>
    </div>
  );
}

/** This chat's compact limit: the provider's, or a later one for a chat that should run longer. */
function CompactWindowRow({
  autoCompact: { window, defaultWindow, onWindowChange },
  maxTokens,
}: {
  readonly autoCompact: ThreadDetailsAutoCompact;
  readonly maxTokens: number | null;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const choices = COMPACT_WINDOW_CHOICES.filter(
    (choice) => choice === window || maxTokens === null || choice <= maxTokens,
  );
  if (window !== null && !choices.includes(window)) choices.unshift(window);
  if (choices.length === 0) return <span />;
  const defaultLabel =
    defaultWindow === null
      ? gt`Default`
      : gt`Default (${{ tokens: formatContextWindowTokens(defaultWindow, locale) }})`;
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            className="flex h-6 min-w-0 cursor-pointer items-center gap-1 rounded-lg pr-1.5 pl-2.5 text-xs whitespace-nowrap outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]"
          />
        }
      >
        <span className="shrink-0 text-muted-foreground">{gt`Compacts at`}</span>
        <span className="flex min-w-0 items-center gap-1 font-medium text-foreground/80 tabular-nums">
          <span className="truncate">
            {window !== null
              ? formatContextWindowTokens(window, locale)
              : defaultWindow !== null
                ? formatContextWindowTokens(defaultWindow, locale)
                : gt`Default`}
          </span>
          <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
        </span>
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup
          value={window === null ? "default" : String(window)}
          onValueChange={(value) => onWindowChange(value === "default" ? null : Number(value))}
        >
          <MenuRadioItem value="default" closeOnClick>
            {defaultLabel}
          </MenuRadioItem>
          {choices.map((choice) => (
            <MenuRadioItem key={choice} value={String(choice)} closeOnClick>
              {formatContextWindowTokens(choice, locale)}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
