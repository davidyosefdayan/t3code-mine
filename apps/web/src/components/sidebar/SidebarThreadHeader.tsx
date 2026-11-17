import { useGT } from "gt-react";
/** The sidebar header: search (with sort and filters inside it) and the new-thread button. */
import { ListFilterChips, type ListFilterChip } from "../page/ListSearchBar";
import { SearchIcon, SquarePenIcon, XIcon } from "lucide-react";
import {
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { SidebarInput, SidebarMenuButton } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { textDirection } from "~/textDirection";

export interface SidebarThreadHeaderProps {
  /** Personal build: one filter menu (state and project), like Pull requests. */
  filterMenu: ReactNode;
  /** Personal build: the sort icon, beside the filters in the search field. */
  sortControl: ReactNode;
  /** Personal build: the filters that are on, as removable chips under the search. */
  filterChips: ReadonlyArray<ListFilterChip>;
  onClearFilters: () => void;
  /** Receives the click so Shift+click can skip the project picker. */
  onNewThread: (event: ReactMouseEvent) => void;
  newThreadDisabled: boolean;
  newThreadShortcutLabel: string | null | undefined;
  newThreadInProjectShortcutLabel: string | null | undefined;
  showNewThreadInProjectHint: boolean;
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onSearchFocus: () => void;
  onSearchKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  isSearching: boolean;
  searchResultCount: number;
  activeSearchResultIndex: number;
  onClearSearch: () => void;
}

export function SidebarThreadHeader({
  filterMenu,
  sortControl,
  filterChips,
  onClearFilters,
  onNewThread,
  newThreadDisabled,
  newThreadShortcutLabel,
  newThreadInProjectShortcutLabel,
  showNewThreadInProjectHint,
  searchInputRef,
  searchQuery,
  onSearchQueryChange,
  onSearchFocus,
  onSearchKeyDown,
  isSearching,
  searchResultCount,
  activeSearchResultIndex,
  onClearSearch,
}: SidebarThreadHeaderProps) {
  const gt = useGT();
  const resultsVisible = searchResultCount > 0;
  // Shrinking results can remove the active option; never leave aria-activedescendant pointing at it.
  const activeResultExists =
    activeSearchResultIndex >= 0 && activeSearchResultIndex < searchResultCount;
  const newThreadLabel = newThreadShortcutLabel
    ? gt`New thread (${{ shortcut: newThreadShortcutLabel }})`
    : gt`New thread`;

  return (
    // Personal build: search with the project scope inside it (both narrow
    // the list), and compose as its own button beside it, like a messages
    // app. Adding a project lives in the scope menu.
    <div className="isolate flex items-start gap-1.5">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex h-8 min-w-0 items-center gap-2 rounded-lg bg-chip ps-2.5 pe-0.5 text-sm text-sidebar-muted-foreground">
          <SearchIcon className="size-3.5 shrink-0 text-(--sidebar-icon-color)" />
          <SidebarInput
            ref={searchInputRef}
            nativeInput
            type="search"
            dir={textDirection(searchQuery) ?? "auto"}
            value={searchQuery}
            onChange={(event) => onSearchQueryChange(event.currentTarget.value)}
            onFocus={onSearchFocus}
            onKeyDown={onSearchKeyDown}
            placeholder={gt({ context: "search field placeholder" })`Search`}
            aria-label={gt`Search threads`}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={resultsVisible}
            aria-controls={resultsVisible ? "sidebar-thread-search-results" : undefined}
            aria-activedescendant={
              activeResultExists
                ? `sidebar-thread-search-result-${activeSearchResultIndex}`
                : undefined
            }
            className="min-w-0 flex-1"
          />
          {isSearching ? (
            <Button
              type="button"
              size="icon-micro"
              variant="ghost-muted"
              className="shrink-0"
              aria-label={gt`Clear thread search`}
              onClick={() => {
                onClearSearch();
                searchInputRef.current?.focus();
              }}
            >
              <XIcon className="size-3" />
            </Button>
          ) : null}
          <span className="flex shrink-0">
            {sortControl}
            {filterMenu}
          </span>
        </div>
        <ListFilterChips chips={filterChips} onClear={onClearFilters} />
      </div>
      {/* Its own filled square beside the field, like a compose button. */}
      <span className="flex shrink-0 rounded-lg bg-chip">
        <SidebarHeaderIconButton
          label={gt`New thread`}
          tooltip={
            showNewThreadInProjectHint ? (
              <span className="flex flex-col gap-0.5">
                <span>{newThreadLabel}</span>
                <span className="text-muted-foreground">
                  {newThreadInProjectShortcutLabel
                    ? gt`New thread in current project: Shift+click (${{ shortcut: newThreadInProjectShortcutLabel }})`
                    : gt`New thread in current project: Shift+click`}
                </span>
              </span>
            ) : (
              newThreadLabel
            )
          }
          className="size-8"
          disabled={newThreadDisabled}
          onClick={onNewThread}
        >
          <SquarePenIcon />
        </SidebarHeaderIconButton>
      </span>
    </div>
  );
}

export function SidebarHeaderIconButton({
  label,
  tooltip = label,
  className,
  children,
  ...rest
}: {
  label: string;
  tooltip?: ReactNode;
  className?: string | undefined;
  children?: ReactNode;
} & Omit<
  ComponentProps<typeof SidebarMenuButton>,
  "children" | "className" | "tooltip" | "aria-label"
>) {
  return (
    <SharedTooltipTrigger
      render={
        <SidebarMenuButton
          size="icon"
          type="button"
          aria-label={label}
          {...rest}
          className={cn("relative size-7 shrink-0 not-pointer-fine:overflow-visible", className)}
        />
      }
      label={tooltip}
    >
      {children}
      <span
        aria-hidden
        className="absolute left-1/2 top-1/2 -z-10 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden"
      />
    </SharedTooltipTrigger>
  );
}
