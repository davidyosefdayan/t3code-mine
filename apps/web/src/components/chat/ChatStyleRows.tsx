// Personal build: the chat-style timeline's own looks (see chatTimelineRows.ts).
// Presentational only; MessagesTimeline reads its row context and passes it in.
import { part, plural, useGT } from "gt-react";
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
      className="flex w-fit items-center rounded-2xl rounded-bl-md bg-agent-bubble px-4 py-3"
      role="status"
      aria-label={gt`The agent is working`}
    >
      <TypingDots />
    </div>
  );
}

/**
 * The line above an agent's message: its name, and the work behind that message. Clicking it
 * shows or hides the work right below it.
 */
export function ChatWorkLineContent(props: {
  sender: ReactNode;
  label: ReactNode;
  expanded: boolean;
  timer?: ReactNode;
  trailing?: ReactNode;
  /** Older work is still loading for the opened line. */
  busy?: boolean;
  onToggle: () => void;
}) {
  const Icon = props.expanded ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <button
        type="button"
        aria-expanded={props.expanded}
        aria-busy={props.busy}
        data-scroll-anchor-ignore
        onClick={props.onToggle}
        className="flex min-w-0 cursor-pointer select-none items-center gap-1.5 rounded-md px-1 py-0.5 text-muted-foreground text-xs tabular-nums transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      >
        {props.sender ? (
          <>
            {props.sender}
            <span aria-hidden>·</span>
          </>
        ) : null}
        <span className="shrink-0">{props.label}</span>
        {props.timer ? <span className="-ml-0.5 shrink-0">{props.timer}</span> : null}
        <Icon className="size-3.5 shrink-0" />
      </button>
      {props.trailing}
    </div>
  );
}

/** Where you left off: a line across the chat above the first message you haven't seen. */
export function ChatUnreadLine({ count }: { count: number }) {
  const gt = useGT();
  return (
    <div
      role="separator"
      className="flex items-center gap-3 pt-1 pb-3 font-medium text-foreground text-xs"
    >
      <span aria-hidden className="h-px flex-1 bg-border" />
      {gt`${plural(
        { count },
        {
          one: part`${{ count }} unread message`,
          other: part`${{ count }} unread messages`,
        },
      )}`}
      <span aria-hidden className="h-px flex-1 bg-border" />
    </div>
  );
}
