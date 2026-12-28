import { T, useGT, useMessages } from "gt-react";
import { cloneElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { ListFilterButton, ListSearchBar, ListSortMenu } from "../page/ListSearchBar";
import { Page, PageEmpty } from "../page/Page";
import { SidebarListLayout } from "../page/SidebarListLayout";
import { SidebarHeaderIconButton } from "../sidebar/SidebarThreadHeader";
import { RefreshIcon } from "../ui/refresh-icon";
import type { PullRequestCompactFilterMenu } from "./PullRequestCompactFilterMenu";
import type { PullRequestFiltersMenu, PullRequestSearchInput } from "./PullRequestListFilters";
import type { PullRequestsColumn } from "./PullRequestsColumn";
import { CLEARED_PULL_REQUEST_FILTERS, pullRequestFilterChips } from "./pullRequestFilterChips";
import { PullRequestGlyph } from "./pullRequestIcons";
import type {
  PullRequestListPreferencePatch,
  PullRequestListPreferences,
} from "./pullRequestListPreferences";
import { usePageSidebarSlot } from "../page/pageSidebarSlot";
import type { PullRequestsSearch } from "./usePullRequestListView";

/**
 * Personal build: the pull request list in the page's sidebar, like the thread list, and an empty
 * page while nothing is open. It reads the page's own search, sort, filter and saved-view
 * elements, so the page file keeps upstream's code.
 */
export function PullRequestsSidebarList(
  props: Pick<
    ComponentProps<typeof PullRequestsColumn>,
    "listBody" | "refreshing" | "onRefresh" | "scrollRef" | "rightPanelOpen"
  > & {
    searchInput: ReactElement<ComponentProps<typeof PullRequestSearchInput>>;
    sortMenu: ReactElement<ComponentProps<typeof PullRequestCompactFilterMenu<string>>>;
    filtersMenu: ReactElement<ComponentProps<typeof PullRequestFiltersMenu>>;
    savedViewsMenu: ReactElement<{
      preferences: PullRequestsSearch;
      onApply: (preferences: PullRequestListPreferences) => void;
      compact?: boolean;
    }>;
  },
) {
  const slot = usePageSidebarSlot();
  return (
    <>
      {slot ? createPortal(<SidebarList {...props} />, slot) : null}
      {props.rightPanelOpen ? null : (
        <Page path={[]}>
          <PageEmpty
            icon={<PullRequestGlyph.pullRequest />}
            title={<T>No pull request open</T>}
            description={<T>Pick one from the list to open it here.</T>}
          />
        </Page>
      )}
    </>
  );
}

function SidebarList(props: ComponentProps<typeof PullRequestsSidebarList>) {
  const gt = useGT();
  const resolve = useMessages();
  const search = props.searchInput.props;
  const sort = props.sortMenu.props;
  const filters = props.filtersMenu.props;
  const { preferences, onApply } = props.savedViewsMenu.props;
  const update = (patch: PullRequestListPreferencePatch) =>
    onApply({ ...preferences, ...patch } as PullRequestListPreferences);
  const chips = pullRequestFilterChips(
    preferences,
    {
      projectTitle: filters.projects.find((project) => project.id === filters.projectId)?.title,
      serverLabel:
        filters.server === undefined
          ? undefined
          : filters.serverOptions.find((option) => option.value === filters.server)?.label,
    },
    update,
    resolve,
  );
  const actions: ReactNode = (
    <>
      <ListSortMenu
        value={sort.value}
        defaultValue="ready"
        options={sort.options}
        onChange={sort.onChange}
      />
      {cloneElement(props.filtersMenu, {
        renderTrigger: (count: number) => <ListFilterButton active={count > 0} />,
      })}
      {cloneElement(props.savedViewsMenu, { compact: true })}
      <SidebarHeaderIconButton
        label={gt`Refresh pull requests`}
        onClick={props.onRefresh}
        disabled={props.refreshing}
      >
        <RefreshIcon size="sm" refreshing={props.refreshing} />
      </SidebarHeaderIconButton>
    </>
  );
  return (
    <div
      {...workspaceAreaProps("pull-requests", 1, gt`Pull requests`)}
      className="@container/pr-list flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <SidebarListLayout
        scrollRef={props.scrollRef}
        header={
          <ListSearchBar
            value={search.value}
            busy={search.busy ?? false}
            onChange={search.onChange}
            onSubmit={search.onSubmit}
            placeholder={gt`Search, or label:bug`}
            ariaLabel={search.label}
            actions={actions}
            chips={chips}
            onClearChips={() => update(CLEARED_PULL_REQUEST_FILTERS)}
          />
        }
      >
        {props.listBody}
      </SidebarListLayout>
    </div>
  );
}
