// Personal build: the row surfaces and the group title shared by the thread
// list and the other sidebar lists.
import { ChevronDownIcon } from "lucide-react";

import { cn } from "~/lib/utils";

// Flat, Arc-like surfaces. List rows have no fill at rest and the open row is
// solid with a hairline in the divider color, so it stands out on a light list.
// Unsent work reads as a "Draft" label on the row's second line rather than a
// tint, which looked like a selection.
export const restSurfaceClassName = "bg-transparent hover:bg-row-hover";
export const activeSurfaceClassName = "bg-row-active ring-1 ring-inset ring-row-active-border";
export const selectedSurfaceClassName =
  "bg-row-selected ring-1 ring-inset ring-row-selected-border";

/** One title style for every group (New threads, Needs you, Pinned, Open,
    Working, Snoozed, Settled): the count and arrow on the right, like
    upstream's shelves. Clicking it collapses or expands the group. */
export function SidebarGroupButton(props: {
  label: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  /** The lifted row would land in this group. */
  isDropTarget?: boolean | undefined;
  /** The count reads as a badge: these chats are waiting on you. */
  emphasis?: boolean | undefined;
  /** The keyboard tree's id for this title (see lib/sidebarTree). */
  rowId?: string | undefined;
}) {
  return (
    <button
      type="button"
      onClick={props.onToggle}
      aria-expanded={props.expanded}
      {...(props.rowId ? { "data-sidebar-row": props.rowId } : {})}
      className={cn(
        "group/label flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-lg px-3.5 text-left text-2xs font-semibold tracking-wider uppercase outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        props.isDropTarget
          ? "text-primary"
          : "text-sidebar-muted-foreground/80 hover:text-sidebar-foreground in-data-[theme-backdrop]:text-sidebar-muted-foreground in-data-[theme-backdrop]:hover:text-sidebar-foreground",
      )}
    >
      <span className="min-w-0 truncate">{props.label}</span>
      {props.emphasis ? (
        <span className="ml-auto inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-2xs font-semibold text-primary-foreground tabular-nums">
          {props.count}
        </span>
      ) : (
        <span className="ml-auto font-medium text-sidebar-muted-foreground/60 tabular-nums in-data-[theme-backdrop]:text-sidebar-muted-foreground">
          {props.count}
        </span>
      )}
      <ChevronDownIcon
        aria-hidden
        className={cn("size-3.5 shrink-0 transition-transform", !props.expanded && "-rotate-90")}
      />
    </button>
  );
}
