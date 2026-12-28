/**
 * Personal build: an issue opened as a page, with the list in the Issues sidebar. The issue
 * panel stays upstream's; these parts only change where its pieces land inside a `Page`.
 */
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { IssueListEntry } from "@t3tools/contracts/issue";
import type { PullRequestRef } from "@t3tools/contracts/pullRequest";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { TagIcon, UsersIcon } from "lucide-react";
import { Children, type ComponentProps } from "react";

import { cn } from "~/lib/utils";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";

import {
  PAGE_READING_COLUMN,
  PAGE_SCROLLER,
  Page,
  PageHeaderActions,
  PageHeaderTabs,
  useInPage,
} from "../page/Page";
import type { RightPanelTabsProps } from "../RightPanelTabs";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { PullRequestDetailTitleRow } from "../pullRequest/PullRequestDetailLayout";
import { GhostBar } from "../pullRequest/PullRequestGhosts";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { PullRequestMetaRow } from "../pullRequest/PullRequestSummaryTab";
import { PullRequestActorLabel, PullRequestMetaLine } from "../pullRequest/pullRequestPresentation";

/** Takes the right panel's place: one issue at a time fills the page, like a chat on Threads. */
export function IssuePageFrame(props: RightPanelTabsProps) {
  // An issue names itself in the header (`IssueDetailTitleRow`); a pull request left open here does not.
  const surface = props.surfaces.find((entry) => entry.id === props.activeSurfaceId);
  return (
    <Page
      path={
        surface?.kind === "pull-request"
          ? [
              <span key="repository" className="truncate">
                {surface.repository}
              </span>,
              <span key="number">#{surface.number}</span>,
            ]
          : []
      }
    >
      <div className="flex min-h-0 flex-1 flex-col">{props.children}</div>
    </Page>
  );
}

/**
 * The issue panel's top row. In a page, the scope and issue link name the issue at the start
 * of the page header and the actions sit at its end. Relies on upstream's order: scope, link,
 * spacer, then the actions.
 */
export function IssueDetailTitleRow(props: ComponentProps<typeof PullRequestDetailTitleRow>) {
  const gt = useGT();
  const inPage = useInPage();
  if (!inPage) return <PullRequestDetailTitleRow {...props} />;
  const [scope, link, , ...actions] = Children.toArray(props.children);
  return (
    <>
      <PageHeaderTabs>
        <WorkspaceBreadcrumb ariaLabel={gt`Location`} className="min-w-0">
          <WorkspaceBreadcrumbItem>{scope}</WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator />
          <WorkspaceBreadcrumbItem current className="min-w-0">
            {link}
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      </PageHeaderTabs>
      <PageHeaderActions>{actions}</PageHeaderActions>
    </>
  );
}

/** A pull request linked from an issue opens on Pull requests, so Back returns to the issue. */
export function useOpenPullRequestPage() {
  const navigate = useNavigate();
  return (reference: PullRequestRef, environmentId: EnvironmentId) =>
    void navigate({
      to: "/pull-requests",
      search: {
        ...readPullRequestListPreferences(),
        repository: reference.repository,
        number: reference.number,
        selectedProjectId: reference.projectId,
        selectedEnvironmentId: environmentId,
        selectedHost: reference.host,
      },
    });
}

/** The placeholder for an issue opened as a page: same header, title and column as once loaded. */
export function IssuePageGhost({ seed }: { seed?: IssueListEntry | null }) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <div role="status" aria-label={gt`Loading issue`} className="flex min-h-0 flex-1 flex-col">
      {seed ? (
        <PageHeaderTabs>
          <WorkspaceBreadcrumb ariaLabel={gt`Location`} className="min-w-0">
            <WorkspaceBreadcrumbItem>{seed.scope}</WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem current>{seed.displayKey}</WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </PageHeaderTabs>
      ) : null}
      <div className={cn("min-h-0 flex-1 overflow-hidden", PAGE_SCROLLER, PAGE_READING_COLUMN)}>
        <div className="flex flex-col gap-4 px-4">
          <div>
            <PullRequestDetailTitleRow className="mt-1 gap-1">
              {seed ? (
                <h2 className="min-w-0 flex-1 pr-7 text-base font-semibold leading-snug">
                  {seed.title}
                </h2>
              ) : (
                <GhostBar className="h-5 w-3/4 motion-safe:animate-skeleton" />
              )}
            </PullRequestDetailTitleRow>
            <PullRequestMetaLine className="mt-2 min-h-5 text-xs text-muted-foreground">
              {seed ? (
                <>
                  <PullRequestActorLabel actor={seed.author} />
                  <span>
                    <T>
                      opened <Var>{formatRelativeTimeLabel(seed.createdAt, messages)}</Var>
                    </T>
                  </span>
                </>
              ) : (
                <GhostBar className="w-48 motion-safe:animate-skeleton" />
              )}
            </PullRequestMetaLine>
          </div>
          <div className="space-y-2 motion-safe:animate-skeleton">
            <PullRequestMetaRow icon={<TagIcon className="size-3.5" />} label={gt`Labels`}>
              <GhostBar className="w-24" />
            </PullRequestMetaRow>
            <PullRequestMetaRow icon={<UsersIcon className="size-3.5" />} label={gt`Assignees`}>
              <GhostBar className="w-20" />
            </PullRequestMetaRow>
          </div>
          <div className="flex flex-col gap-2.5 rounded-lg border border-border/60 p-3 motion-safe:animate-skeleton">
            <GhostBar className="w-20" />
            <GhostBar className="h-3.5 w-full" />
            <GhostBar className="h-3.5 w-5/6" />
            <GhostBar className="h-3.5 w-2/3" />
          </div>
        </div>
      </div>
    </div>
  );
}
