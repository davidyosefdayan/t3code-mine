// Personal build: the issue filters that are on, as removable chips under the
// Issues sidebar's search bar.
import { plural, part, type useGT } from "gt-react";

import type { ListFilterChip } from "../page/ListSearchBar";
import type { PullRequestFilterOption } from "../pullRequest/PullRequestListFilters";
import type { IssuesSearch } from "./IssuesPage";

export type IssuesSearchPatch = { [Key in keyof IssuesSearch]?: IssuesSearch[Key] | undefined };

export function issueFilterChips(
  gt: ReturnType<typeof useGT>,
  search: IssuesSearch,
  options: {
    readonly state: ReadonlyArray<PullRequestFilterOption<string>>;
    readonly involvement: ReadonlyArray<PullRequestFilterOption<string>>;
    readonly host: ReadonlyArray<PullRequestFilterOption<string>>;
  },
  hiddenProjectCount: number,
  update: (patch: IssuesSearchPatch) => void,
): ListFilterChip[] {
  const labelOf = (list: ReadonlyArray<PullRequestFilterOption<string>>, value: string) =>
    list.find((option) => option.value === value)?.label;
  const chips: ListFilterChip[] = [];
  const state = labelOf(options.state, search.status);
  if (search.status !== "open" && state) {
    chips.push({ key: "state", label: state, onRemove: () => update({ status: "open" }) });
  }
  const involvement = labelOf(options.involvement, search.who);
  if (search.who !== "all" && involvement) {
    chips.push({ key: "who", label: involvement, onRemove: () => update({ who: "all" }) });
  }
  const host = search.host ? labelOf(options.host, search.host) : undefined;
  if (host) {
    chips.push({ key: "host", label: host, onRemove: () => update({ host: undefined }) });
  }
  if (search.assignee) {
    chips.push({
      key: "assignee",
      label: gt`Assigned to ${{ assignee: search.assignee }}`,
      onRemove: () => update({ assignee: undefined }),
    });
  }
  for (const label of search.label ?? []) {
    chips.push({
      key: `label:${label}`,
      label,
      onRemove: () => update({ label: (search.label ?? []).filter((entry) => entry !== label) }),
    });
  }
  if (hiddenProjectCount > 0) {
    chips.push({
      key: "projects",
      label: gt`${plural(
        { count: hiddenProjectCount },
        {
          one: part`${{ count: hiddenProjectCount }} project hidden`,
          other: part`${{ count: hiddenProjectCount }} projects hidden`,
        },
      )}`,
      onRemove: () => update({ hideProjects: [] }),
    });
  }
  return chips;
}
