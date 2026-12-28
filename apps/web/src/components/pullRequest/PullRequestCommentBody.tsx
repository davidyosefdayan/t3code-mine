import { useGT } from "gt-react";
import { useId, useRef, useState, type ComponentProps } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { PullRequestMarkdown } from "./PullRequestMarkdown";
import { observeResize } from "~/lib/observeResize";
import { LRUCache } from "~/lib/lruCache";

// Right-panel tabs unmount when switched away, so expansion outlives the component.
const expandedComments = new LRUCache<boolean>(256, 64 * 1024);

export function PullRequestCommentBody({
  className,
  expandedKey,
  ...props
}: ComponentProps<typeof PullRequestMarkdown> & { expandedKey: string }) {
  const gt = useGT();
  const [expanded, setExpandedState] = useState(() => expandedComments.get(expandedKey) ?? false);
  const setExpanded = (next: boolean) => {
    expandedComments.set(expandedKey, next, 8 + expandedKey.length * 2);
    setExpandedState(next);
  };
  const [overflowing, setOverflowing] = useState(false);
  const clip = useRef<HTMLDivElement>(null);
  const id = useId();

  return (
    <div className={cn("min-w-0", className)}>
      <div
        ref={clip}
        id={id}
        className={cn(
          "relative",
          !expanded && "max-h-[240px] overflow-hidden",
          // Personal build: a mask, not a painted gradient, so it fades into translucent themes too.
          overflowing &&
            !expanded &&
            "[mask-image:linear-gradient(to_bottom,black_calc(100%-2.5rem),transparent)]",
        )}
        onFocusCapture={() => setExpanded(true)}
      >
        <div
          ref={(element) => {
            if (element === null) return;
            return observeResize(element, ([entry]) => {
              if (entry) setOverflowing(entry.contentRect.height > 240);
            });
          }}
        >
          <PullRequestMarkdown {...props} />
        </div>
      </div>
      {overflowing ? (
        <Button
          size="xs"
          variant="ghost-muted"
          className="mt-2"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => {
            if (expanded) clip.current?.scrollIntoView({ block: "nearest" });
            setExpanded(!expanded);
          }}
        >
          {expanded ? gt`Show less` : gt`Show full comment`}
        </Button>
      ) : null}
    </div>
  );
}
