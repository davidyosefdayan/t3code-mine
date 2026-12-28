// Personal build: the pull request filters that are on, as removable chips
// under the sidebar search bar.
import { msg, mSource, type Msg } from "gt-react";

import { type MessageResolver } from "~/i18n/messages";
import type { ListFilterChip } from "../page/ListSearchBar";
import type { PullRequestListPreferencePatch } from "./pullRequestListPreferences";
import { INVOLVEMENT_TABS, STATE_TABS } from "./pullRequestListOptions";
import type { PullRequestsSearch } from "./usePullRequestListView";

const DRAFT_LABEL: Record<string, string | Msg> = {
  only: msg("Drafts only"),
  hide: msg("No drafts"),
};
const REVIEW_LABEL: Record<string, string | Msg> = {
  approved: msg({ context: "review decision" })`Approved`,
  "changes-requested": msg("Changes requested"),
  "review-required": msg("Review required"),
  none: msg("No reviews"),
};
const CHECKS_LABEL: Record<string, string | Msg> = {
  passing: msg("Checks passing"),
  failing: msg("Checks failing"),
};

/** Everything the chips can turn off, back to the list's defaults, in one update. */
export const CLEARED_PULL_REQUEST_FILTERS = {
  state: "open",
  involvement: "all",
  projectId: undefined,
  environmentId: undefined,
  host: undefined,
  author: undefined,
  labels: undefined,
  draft: undefined,
  review: undefined,
  checks: undefined,
} as const satisfies PullRequestListPreferencePatch;

export function pullRequestFilterChips(
  search: PullRequestsSearch,
  scope: { readonly projectTitle?: string | undefined; readonly serverLabel?: string | undefined },
  update: (patch: PullRequestListPreferencePatch) => void,
  resolve: MessageResolver = mSource,
): ListFilterChip[] {
  const chips: ListFilterChip[] = [];
  if (search.state !== "open") {
    const tab = STATE_TABS.find((entry) => entry.value === search.state);
    chips.push({
      key: "state",
      label:
        search.state === "all"
          ? resolve(msg({ context: "pull request state filter" })`Any state`)
          : tab
            ? resolve(tab.label)
            : search.state,
      onRemove: () => update({ state: "open" }),
    });
  }
  if (search.involvement !== "all") {
    const tab = INVOLVEMENT_TABS.find((entry) => entry.value === search.involvement);
    chips.push({
      key: "involvement",
      label: tab ? resolve(tab.label) : search.involvement,
      onRemove: () => update({ involvement: "all" }),
    });
  }
  if (scope.projectTitle) {
    chips.push({
      key: "project",
      label: scope.projectTitle,
      onRemove: () => update({ projectId: undefined }),
    });
  }
  if (scope.serverLabel) {
    chips.push({
      key: "server",
      label: scope.serverLabel,
      onRemove: () => update({ environmentId: undefined, projectId: undefined }),
    });
  }
  if (search.host) {
    chips.push({ key: "host", label: search.host, onRemove: () => update({ host: undefined }) });
  }
  if (search.author) {
    chips.push({
      key: "author",
      label: resolve(msg`by ${{ author: search.author }}`),
      onRemove: () => update({ author: undefined }),
    });
  }
  for (const label of search.labels ?? []) {
    chips.push({
      key: `label:${label}`,
      label,
      onRemove: () => update({ labels: (search.labels ?? []).filter((entry) => entry !== label) }),
    });
  }
  const draft = search.draft ? DRAFT_LABEL[search.draft] : undefined;
  if (search.draft) {
    chips.push({
      key: "draft",
      label: draft ? resolve(draft) : search.draft,
      onRemove: () => update({ draft: undefined }),
    });
  }
  const review = search.review ? REVIEW_LABEL[search.review] : undefined;
  if (search.review) {
    chips.push({
      key: "review",
      label: review ? resolve(review) : search.review,
      onRemove: () => update({ review: undefined }),
    });
  }
  const checks = search.checks ? CHECKS_LABEL[search.checks] : undefined;
  if (search.checks) {
    chips.push({
      key: "checks",
      label: checks ? resolve(checks) : search.checks,
      onRemove: () => update({ checks: undefined }),
    });
  }
  return chips;
}
