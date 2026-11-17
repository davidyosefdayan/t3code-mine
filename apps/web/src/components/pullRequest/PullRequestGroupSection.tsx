// Personal build: a pull request group under the Threads list's group title, which folds it.
import { useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { SidebarGroupButton } from "../sidebar/ThreadRowParts";

export function PullRequestGroupSection({
  group,
  count,
  children,
}: {
  group: { key: string; label: string };
  count: number;
  children: ReactNode;
}) {
  const resolve = useMessages();
  const [expanded, setExpanded] = useState(true);
  if (!group.label) return <div className="flex flex-col gap-0.5 first:pt-3">{children}</div>;
  const label = resolve(group.label);
  return (
    <section aria-label={label} className="flex flex-col gap-0.5 first:pt-3">
      <SidebarGroupButton
        label={label}
        count={count}
        expanded={expanded}
        onToggle={() => setExpanded(!expanded)}
      />
      {expanded ? children : null}
    </section>
  );
}
