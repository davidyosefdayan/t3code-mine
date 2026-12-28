// Personal build: who wrote a message, and what happened to the chat, in the chat-style timeline.
import { useAtomValue } from "@effect/atom-react";
import { resolveModelSwitchChange } from "@t3tools/client-runtime/handoff";
import { runStopReasonLabel } from "@t3tools/client-runtime/contract-labels";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2ThreadReference,
  RUN_STOPPED_BY_USER_REASON,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { useGT, useMessages } from "gt-react";
import {
  ArrowRightLeftIcon,
  CircleStopIcon,
  FolderSymlinkIcon,
  GitForkIcon,
  type LucideIcon,
  TriangleAlertIcon,
  ZapIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  shouldShowInstanceBadge,
} from "../../providerInstances";
import { providersIgnoringCheckedAtAtom, serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import type { ChatSender } from "./chatTimelineModel";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { getTriggerDisplayModelName } from "./providerIconUtils";
import { ThreadNameLink } from "./ThreadNameLink";

function resolveSender(
  sender: ChatSender,
  providers: ReadonlyArray<ServerProvider>,
  settings: ServerSettings | null,
) {
  const derived = deriveProviderInstanceEntries(providers);
  const entries = settings ? applyProviderInstanceSettings(derived, settings, null) : derived;
  const entry = entries.find((candidate) => candidate.instanceId === sender.instanceId);
  const model = entry?.models.find((candidate) => candidate.slug === sender.model);
  const modelName = model ? getTriggerDisplayModelName(model, entry?.driverKind) : sender.model;
  const agentName = entry?.displayName ?? sender.instanceId;
  return {
    entry,
    showBadge: entry !== undefined && shouldShowInstanceBadge(entry, entries),
    agentName,
    // "Claude Opus 5.6", but never "Grok Grok 5".
    name: modelName.toLowerCase().startsWith(agentName.toLowerCase())
      ? modelName
      : `${agentName} ${modelName}`,
  };
}

function useSender(environmentId: EnvironmentId, sender: ChatSender) {
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  return resolveSender(sender, providers, settings);
}

function SenderIcon({ sender }: { sender: ReturnType<typeof resolveSender> }) {
  const { entry, agentName } = sender;
  return (
    <ProviderInstanceIcon
      driverKind={entry?.driverKind ?? ProviderDriverKind.make(agentName)}
      displayName={agentName}
      accentColor={entry?.accentColor}
      acpRegistryAgentId={entry?.acpRegistryAgentId}
      acpRegistryIconUrl={entry?.acpRegistryIconUrl}
      showBadge={sender.showBadge}
      size="compact"
      indicatorBackground="var(--background)"
    />
  );
}

/** The agent that did the work, in one color and weight so it reads as one name. */
export function ChatSenderName(props: { environmentId: EnvironmentId; sender: ChatSender }) {
  const sender = useSender(props.environmentId, props.sender);
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <SenderIcon sender={sender} />
      <span className="truncate font-medium text-foreground">{sender.name}</span>
    </span>
  );
}

/**
 * The one look for something that happened to the chat: a small box in the middle with its icon and
 * one short sentence. It never folds open and holds at most one button.
 */
export function ChatEvent(props: {
  readonly icon?: LucideIcon | undefined;
  readonly danger?: boolean | undefined;
  readonly children: ReactNode;
  readonly action?: { readonly label: string; readonly onClick: () => void } | null | undefined;
}) {
  const Icon = props.icon;
  return (
    <div
      className={cn(
        "mx-auto flex w-fit max-w-[75%] items-center gap-1.5 rounded-lg bg-agent-bubble px-2.5 py-1.5 text-xs",
        props.danger ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {Icon ? <Icon aria-hidden className="size-3.5 shrink-0" /> : null}
      <span className="min-w-0 wrap-anywhere">{props.children}</span>
      {props.action ? (
        <Button size="xs" variant="ghost-muted" onClick={props.action.onClick}>
          {props.action.label}
        </Button>
      ) : null}
    </div>
  );
}

export function ChatSwitchEvent(props: {
  readonly environmentId: EnvironmentId;
  readonly row: Extract<MessagesTimelineRow, { kind: "chat-switch" }>;
}) {
  const gt = useGT();
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(props.environmentId));
  const { name } = useSender(props.environmentId, props.row.to);
  const { modelSwitch } = props.row;
  const change = modelSwitch ? resolveModelSwitchChange(modelSwitch, providers) : undefined;
  if (change === null) return null;
  return (
    <ChatEvent icon={ArrowRightLeftIcon}>
      {change && !change.modelChanged && change.effort
        ? gt`Effort changed to ${{ effort: change.effort.to }}`
        : gt`Switched to ${{ name }}`}
    </ChatEvent>
  );
}

export function ChatMovedEvent() {
  const gt = useGT();
  return <ChatEvent icon={FolderSymlinkIcon}>{gt`Moved to its own copy of the project`}</ChatEvent>;
}

/** The lifecycle events that read as updates about the chat; null for cards and agents. */
export function ChatLifecycleEvent(props: {
  readonly environmentId: EnvironmentId;
  readonly item: OrchestrationV2ProjectedTurnItem["item"];
  readonly sender: ChatSender | null;
  readonly stoppedBy: OrchestrationV2ThreadReference | undefined;
  readonly onRetry: (() => void) | undefined;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { item } = props;
  if (item.type === "run_interrupt_result") {
    return (
      <StopEvent
        environmentId={props.environmentId}
        sender={props.sender}
        reason={isUserStop(item.message) ? null : runStopReasonLabel(item.message, m)}
        stoppedBy={props.stoppedBy}
        onOpenThread={props.onOpenThread}
        onRetry={props.onRetry}
      />
    );
  }
  if (item.type === "handoff") {
    return (
      <ChatEvent icon={ArrowRightLeftIcon} danger>
        {gt`Couldn't pass the conversation to ${{ agent: item.toModel ?? item.toProviderInstanceId }}`}
      </ChatEvent>
    );
  }
  if (item.type === "fork") {
    const source = item.source.type === "run" ? item.source.threadId : null;
    return (
      <ChatEvent
        icon={GitForkIcon}
        action={{
          label: source === null ? gt`Open fork` : gt`Open original`,
          onClick: () => props.onOpenThread(source ?? item.targetThreadId),
        }}
      >
        {source === null ? gt`Forked to a new chat` : gt`Forked from another chat`}
      </ChatEvent>
    );
  }
  return null;
}

// Older servers wrote the second one.
const isUserStop = (message: string) =>
  message === "" || message === RUN_STOPPED_BY_USER_REASON || message === "Run interrupted by user";

function StopEvent(props: {
  readonly environmentId: EnvironmentId;
  readonly sender: ChatSender | null;
  readonly reason: string | null;
  readonly stoppedBy: OrchestrationV2ThreadReference | undefined;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
  readonly onRetry: (() => void) | undefined;
}) {
  const gt = useGT();
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(props.environmentId));
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const agent = props.sender
    ? resolveSender(props.sender, providers, settings).agentName
    : gt`the agent`;
  return (
    <ChatEvent
      icon={CircleStopIcon}
      action={props.onRetry ? { label: gt`Retry`, onClick: props.onRetry } : null}
    >
      {props.reason ?? gt`You stopped ${{ agent }}`}
      {props.stoppedBy ? (
        <>
          {" "}
          <ThreadNameLink
            environmentId={props.environmentId}
            reference={props.stoppedBy}
            onOpenThread={props.onOpenThread}
          />
        </>
      ) : null}
    </ChatEvent>
  );
}

/** A notice from T3 Code or the provider, such as a restart. */
export function ChatNoticeEvent(props: { readonly warning: boolean; readonly text: string }) {
  return <ChatEvent icon={props.warning ? TriangleAlertIcon : ZapIcon}>{props.text}</ChatEvent>;
}
