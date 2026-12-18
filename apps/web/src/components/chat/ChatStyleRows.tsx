// Personal build: the chat-style timeline's own looks (see chatTimelineRows.ts).
// Presentational only; MessagesTimeline reads its row context and passes it in.
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { observeVisibleAnimation } from "~/lib/visibleAnimation";

/**
 * Your messages are a theme-color bubble. The overrides make the text, chips,
 * borders, and controls (such as "Show full message") inside it read light.
 */
export const USER_BUBBLE_CLASS_NAME =
  "chat-user-bubble rounded-2xl rounded-br-md bg-message px-4 py-2.5 text-message-foreground [--contrast-message-foreground:var(--message-action-foreground)] [--message-surface:var(--message-action)] [--contrast-foreground:var(--message-action-foreground)] [--foreground:var(--message-action-foreground)] [--contrast-border:color-mix(in_srgb,var(--message-action-foreground)_35%,transparent)] [--contrast-muted-foreground:color-mix(in_srgb,var(--message-action-foreground)_80%,transparent)] [--accent:color-mix(in_srgb,var(--message-action-foreground)_14%,transparent)] [--info-foreground:var(--message-action-foreground)] [&_[data-slot=context-chip]]:[--context-chip-accent:var(--message-action-foreground)] [&_[data-slot=context-chip]]:[--context-chip-foreground:var(--message-action-foreground)]";

/** The agent's answer, and what it tells you along the way: a gray bubble. */
export const AGENT_BUBBLE_CLASS_NAME =
  "w-fit max-w-full rounded-2xl rounded-bl-md bg-agent-bubble px-4 py-2.5";

// Each row draws its own piece of the rail. The list places rows on rounded pixels,
// sometimes a few apart, so every piece after the first reaches well up into the row
// above; any gap the list leaves stays covered. flow-root keeps a card's margin (an
// approval, a question) inside the row, where it would push the row down.
export const CHAT_RAIL_CLASS_NAME =
  "relative flow-root ms-2 ps-3.5 before:absolute before:-top-2 before:bottom-0 before:start-0 before:w-0.5 before:bg-border";
export const CHAT_RAIL_START_CLASS_NAME = "before:top-0";

/** Typing dots. The steps() timing keeps them to a few repaints a cycle; they pause off screen. */
function TypingDots() {
  return (
    <span ref={observeVisibleAnimation} className="flex shrink-0 items-center gap-1" aria-hidden>
      <span className="chat-typing-dot" />
      <span className="chat-typing-dot" />
      <span className="chat-typing-dot" />
    </span>
  );
}

/** While the agent works, a typing bubble sits where its answer will appear. */
export function ChatTypingTimelineRow({ hidden }: { hidden: boolean }) {
  const gt = useGT();
  if (hidden) return null;
  return (
    <div
      className="mt-1 flex w-fit items-center rounded-2xl rounded-bl-md bg-agent-bubble px-4 py-3"
      role="status"
      aria-label={gt`The agent is working`}
    >
      <TypingDots />
    </div>
  );
}

/**
 * A turn's work line: "Worked for …" once it settles, the current step while
 * it works. Clicking it shows or hides the work right below it.
 */
export function ChatWorkLineContent(props: {
  label: ReactNode;
  expanded: boolean;
  canExpand: boolean;
  timer?: ReactNode;
  trailing?: ReactNode;
  /** Older work is still loading for the opened line. */
  busy?: boolean;
  onToggle: () => void;
}) {
  const Icon = props.expanded ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div className="flex min-w-0 items-center gap-2 py-0.5">
      <button
        type="button"
        aria-expanded={props.canExpand ? props.expanded : undefined}
        disabled={!props.canExpand}
        aria-busy={props.busy}
        data-scroll-anchor-ignore
        onClick={props.onToggle}
        className="flex min-w-0 cursor-pointer select-none items-center gap-2 rounded-md px-1.5 py-0.5 text-muted-foreground text-xs tabular-nums transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 disabled:cursor-default disabled:hover:text-muted-foreground"
      >
        <span className="min-w-0 truncate">{props.label}</span>
        {props.timer ? <span className="shrink-0 opacity-70">{props.timer}</span> : null}
        {props.canExpand ? <Icon className="size-3.5 shrink-0" /> : null}
      </button>
      {props.trailing}
    </div>
  );
}
