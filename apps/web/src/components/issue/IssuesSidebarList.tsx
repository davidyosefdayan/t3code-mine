import type { IssueListSort, IssueTrackerSummary } from "@t3tools/contracts/issue";
import { T, useGT } from "gt-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { workspaceAreaProps } from "../../lib/workspaceFocus";
import {
  ListFilterButton,
  ListSearchBar,
  ListSortMenu,
  type ListSortOption,
} from "../page/ListSearchBar";
import { Page, PageEmpty } from "../page/Page";
import { SidebarListGroup, SidebarListLayout } from "../page/SidebarListLayout";
import {
  PullRequestFilterOptionIcon,
  type PullRequestFilterOption,
} from "../pullRequest/PullRequestListFilters";
import { SavedViewsMenu } from "../SavedViewsMenu";
import { SidebarHeaderIconButton } from "../sidebar/SidebarThreadHeader";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { RefreshIcon } from "../ui/refresh-icon";
import { issueFilterChips, type IssuesSearchPatch } from "./issueFilterChips";
import { IssueFiltersMenu } from "./IssueListFilterPickers";
import type { IssuesSearch } from "./IssuesPage";
import { IssueGlyph, issueTrackerPresentation } from "./issuePresentation";
import { ISSUE_SAVED_VIEWS } from "./issueSavedViews";

type FilterOptions<Value extends string> = ReadonlyArray<PullRequestFilterOption<Value>>;

/**
 * Personal build: the issue list drawn in the Issues sidebar, like Pull requests:
 * one search bar (tracker, sort, filters, saved views and refresh at its end, the
 * filters that are on as chips under it), then the rows.
 */
export function IssuesSidebarList(props: {
  slot: HTMLElement;
  search: IssuesSearch;
  onSearch: (patch: IssuesSearchPatch) => void;
  busy: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  options: {
    readonly state: FilterOptions<IssuesSearch["status"]>;
    readonly involvement: FilterOptions<IssuesSearch["who"]>;
    readonly sort: ReadonlyArray<ListSortOption<IssueListSort>>;
    readonly host: FilterOptions<string>;
  };
  filters: Pick<ComponentProps<typeof IssueFiltersMenu>, "scopes" | "projects" | "hiddenProjects">;
  children: ReactNode;
}) {
  const gt = useGT();
  const { search, onSearch, options } = props;
  return createPortal(
    <div
      {...workspaceAreaProps("issues", 1, gt`Issues`)}
      className="@container/issue-list flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <SidebarListLayout
        header={
          <ListSearchBar
            value={search.q ?? ""}
            busy={props.busy}
            onChange={(q) => onSearch({ q: q || undefined })}
            onSubmit={(q) => onSearch({ q: q || undefined })}
            placeholder={gt`Search issues`}
            ariaLabel={gt`Search issues`}
            chips={issueFilterChips(
              gt,
              search,
              options,
              props.filters.hiddenProjects.size,
              onSearch,
            )}
            onClearChips={() =>
              onSearch({
                status: "open",
                who: "all",
                host: undefined,
                assignee: undefined,
                label: [],
                hideProjects: [],
              })
            }
            actions={
              <>
                {/* "All" plus one tracker is nothing to choose between. */}
                {options.host.length > 2 ? (
                  <TrackerMenu
                    label={gt`Filter by tracker`}
                    value={search.host ?? ""}
                    options={options.host}
                    onChange={(host) => onSearch({ host: host || undefined })}
                  />
                ) : null}
                <ListSortMenu
                  value={search.order ?? "updated"}
                  defaultValue="updated"
                  options={options.sort}
                  onChange={(order) =>
                    onSearch({ order: order === "created" ? "created" : undefined })
                  }
                />
                <IssueFiltersMenu
                  {...props.filters}
                  renderTrigger={(count) => <ListFilterButton active={count > 0} />}
                  state={search.status}
                  stateOptions={options.state}
                  onState={(status) => onSearch({ status })}
                  involvement={search.who}
                  involvementOptions={options.involvement}
                  onInvolvement={(who) => onSearch({ who })}
                  labels={search.label ?? []}
                  onLabels={(label) => onSearch({ label })}
                  assignee={search.assignee}
                  onAssignee={(assignee) => onSearch({ assignee })}
                  onHiddenProjects={(hideProjects) => onSearch({ hideProjects })}
                />
                <SavedViewsMenu
                  compact
                  kind={ISSUE_SAVED_VIEWS}
                  preferences={search}
                  onApply={(view) =>
                    // Explicit clears replace the old list scope; the selected issue stays open.
                    onSearch({
                      who: view.who,
                      status: view.status,
                      hideProjects: view.hideProjects,
                      host: view.host,
                      q: view.q,
                      label: view.label,
                      assignee: view.assignee,
                      order: view.order,
                    })
                  }
                />
                <SidebarHeaderIconButton
                  label={gt`Refresh issues`}
                  onClick={props.onRefresh}
                  disabled={props.refreshing}
                >
                  <RefreshIcon size="sm" refreshing={props.refreshing} />
                </SidebarHeaderIconButton>
              </>
            }
          />
        }
      >
        {props.children}
      </SidebarListLayout>
    </div>,
    props.slot,
  );
}

/**
 * Personal build: stands in for the Issues page's list column. With the Issues sidebar
 * on screen the list draws there, and the page shows the open issue or says none is open.
 */
export function IssueListColumn({
  sidebar,
  idle,
  ...props
}: ComponentProps<"div"> & { sidebar: ReactNode; idle: boolean }) {
  if (sidebar === null) return <div {...props} />;
  return (
    <>
      {sidebar}
      {idle ? (
        <Page path={[]}>
          <PageEmpty
            icon={<IssueGlyph.issue />}
            title={<T>No issue open</T>}
            description={<T>Pick one from the list to open it here.</T>}
          />
        </Page>
      ) : null}
    </>
  );
}

// Folded trackers stay folded while the list reloads under new filters.
const foldedTrackers = new Set<string>();

/** Personal build: a tracker's rows under the thread list's group title, which folds them. */
export function IssueTrackerGroup(props: {
  trackerKey: string;
  tracker: IssueTrackerSummary;
  presentation: ReturnType<typeof issueTrackerPresentation>;
  count: number;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(() => !foldedTrackers.has(props.trackerKey));
  const name = props.presentation.providerName;
  // The tracker's own site needs no host; a self-hosted one does.
  const label = [name.toLowerCase(), `${name.toLowerCase()}.com`].includes(props.tracker.host)
    ? name
    : `${name} · ${props.tracker.host}`;
  return (
    <SidebarListGroup
      label={label}
      count={props.count}
      expanded={expanded}
      onToggle={() => {
        if (expanded) foldedTrackers.add(props.trackerKey);
        else foldedTrackers.delete(props.trackerKey);
        setExpanded(!expanded);
      }}
    >
      {props.children}
    </SidebarListGroup>
  );
}

/** The tracker picker as an icon in the search bar, showing the chosen tracker's icon. */
function TrackerMenu(props: {
  label: string;
  value: string;
  options: FilterOptions<string>;
  onChange: (value: string) => void;
}) {
  const current = props.options.find((option) => option.value === props.value) ?? props.options[0];
  if (!current) return null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <SidebarHeaderIconButton
            label={`${props.label}: ${current.label}`}
            isActive={current !== props.options[0]}
          />
        }
      >
        <PullRequestFilterOptionIcon option={current} />
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuRadioGroup value={props.value} onValueChange={(next) => props.onChange(next)}>
          {props.options.map((option) => (
            <MenuRadioItem
              key={option.value}
              value={option.value}
              disabled={option.unavailable !== undefined}
            >
              <span className="flex min-w-0 items-center gap-2">
                <PullRequestFilterOptionIcon option={option} />
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
