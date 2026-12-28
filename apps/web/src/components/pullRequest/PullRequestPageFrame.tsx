// Personal build: with the list in the sidebar, the open pull request fills a page, one at a
// time like a chat on Threads. Takes the right panel's props so the page swaps only the tag.
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";
import { useEffect, type ComponentProps } from "react";

import { useSharedPullRequestSummary } from "~/state/pullRequests";
import type { PullRequestSurface } from "../../rightPanelStore";
import { Page } from "../page/Page";
import type { RightPanelTabs } from "../RightPanelTabs";
import { NumberLink } from "./PullRequestDetailCrumbs";
import { openOnHostLabel } from "./pullRequestLinkContextMenu";
import { resolvePullRequestState } from "./pullRequestPresentation";
import { pullRequestPanelReference } from "./usePullRequestDetail";

export function PullRequestPageFrame(props: ComponentProps<typeof RightPanelTabs>) {
  const surface = props.surfaces.find(
    (candidate): candidate is PullRequestSurface =>
      candidate.kind === "pull-request" && candidate.id === props.activeSurfaceId,
  );
  const { surfaces, onCloseOtherSurfaces } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the right panel store keeps every opened pull request as a tab; a page shows one, so the rest close
  useEffect(() => {
    if (surface !== undefined && surfaces.length > 1) onCloseOtherSurfaces(surface);
  }, [surface, surfaces.length, onCloseOtherSurfaces]);
  if (!props.open || surface === undefined) return null;
  return (
    <Page
      path={[
        <span key="repository" className="truncate">
          {surface.repository}
        </span>,
        <PullRequestPageNumber
          key="number"
          surface={surface}
          environmentId={
            (surface.environmentId as EnvironmentId | undefined) ?? props.environmentId
          }
        />,
      ]}
    >
      <div className="flex min-h-0 flex-1 flex-col">{props.children}</div>
    </Page>
  );
}

/** Upstream's number link from the panel crumbs: state color, opens on the host, right-click menu. */
function PullRequestPageNumber({
  surface,
  environmentId,
}: {
  surface: PullRequestSurface;
  environmentId: EnvironmentId | null;
}) {
  const resolve = useMessages();
  const summary = useSharedPullRequestSummary(
    environmentId,
    pullRequestPanelReference({ ...surface, projectId: surface.projectId as ProjectId }),
    { restoreDetail: true },
  );
  if (summary === null) return <span>#{surface.number}</span>;
  return (
    <NumberLink
      detail={summary}
      threadRef={null}
      toneClassName={
        resolvePullRequestState(
          { state: summary.state, isDraft: summary.isDraft ?? false },
          resolve,
        ).toneClassName
      }
      openOnHostText={openOnHostLabel(sourceControlClients.get(summary.provider), resolve)}
      focusable
    />
  );
}
