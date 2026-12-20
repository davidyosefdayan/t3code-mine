import {
  ChartColumnBigIcon,
  Icon,
  MessagesSquareIcon,
  TriangleAlertIcon,
  type IconNode,
} from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { useGT, useMessages } from "gt-react";
import {
  NAVIGATION_ENTRY_LABELS,
  OPTIONAL_NAVIGATION_ENTRIES,
} from "@t3tools/client-runtime/navigation-entries";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { readLocalApi } from "../../localApi";
import { cn, isMacPlatform } from "../../lib/utils";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { useEnvironments } from "../../state/environments";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { IssueGlyph } from "../issue/issuePresentation";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SidebarMenu } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SidebarHostPressureWarning } from "./SidebarHostPressureWarning";
import { SkillsIcon } from "../skills/SkillsIcon";
import { ForkUpdateRailButton } from "./ForkUpdateRailButton";
import { RailDot } from "./RailDot";
import { SidebarUpdateArchitectureWarning, SidebarUpdatePill } from "./SidebarUpdatePill";
import { useNavigateToMainApp } from "./mainAppLocation";
import { useNeedsYouCounts } from "../needsYouCount";

// Route chunks behind the rail: the thread views and each rail page.
const RAIL_ROUTE_IDS = [
  "/_chat/",
  "/_chat/$environmentId/$threadId",
  "/_chat/draft/$draftId",
  "/_chat/pull-requests",
  "/_chat/issues",
  "/usage",
  "/skills",
  "/settings",
  "/settings/general",
] as const;

// Lucide's settings gear, with the hub as a second subpath of the same shape so
// the filled (active) gear keeps its hole under evenodd.
const settingsGear: IconNode = [
  [
    "path",
    {
      d: "M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
      fillRule: "evenodd",
      key: "gear",
    },
  ],
];

// Issues' dot-in-a-circle, filled with a ring cut out around the dot so the dot
// still shows on the active page.
const issueFilled: IconNode = [
  [
    "path",
    {
      d: "M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20M12 7.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9",
      fillRule: "evenodd",
      key: "disc",
    },
  ],
  ["circle", { cx: "12", cy: "12", r: "1", key: "dot" }],
];

// Personal build: a Slack-style app rail, one icon per page, left of the page's sidebar.
// Threads is home; Pull requests, Issues, Usage, Skills, and Settings are separate pages.
// `activeFill` selects the icon parts that fill in on the active page.
// `dot` marks the page as having something waiting for you.
function RailButton(props: {
  label: string;
  active: boolean;
  activeFill: string;
  dot?: boolean;
  /** Richer hover content than the label, such as Usage's limits. */
  tooltip?: ReactNode;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={props.label}
            aria-current={props.active ? "page" : undefined}
            onClick={props.onClick}
            className={cn(
              "group/rail-item relative flex size-9 cursor-pointer items-center justify-center rounded-lg text-sidebar-muted-foreground outline-none hover:bg-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&_svg]:size-[18px]",
              props.active && [
                "bg-row-active text-sidebar-foreground hover:bg-row-active",
                props.activeFill,
              ],
            )}
          />
        }
      >
        {props.children}
        {props.dot ? <RailDot /> : null}
      </TooltipTrigger>
      <TooltipPopup side="right">{props.tooltip ?? props.label}</TooltipPopup>
    </Tooltip>
  );
}

function AppWarnings() {
  return (
    <SidebarMenu>
      <SidebarHostPressureWarning />
      <SidebarUpdateArchitectureWarning />
    </SidebarMenu>
  );
}

/**
 * Personal build: warnings about the whole app (this machine under load, a build for the wrong
 * chip) sit behind one rail icon on every page, not in the thread list's footer. A hidden copy
 * of the warnings decides whether the icon shows, as each warning hides itself when not needed.
 */
function RailWarnings() {
  const gt = useGT();
  return (
    <div className="flex [&:not(:has([data-rail-warnings-probe]_li))]:hidden">
      <div data-rail-warnings-probe="" hidden>
        <AppWarnings />
      </div>
      <Popover>
        <Tooltip>
          <TooltipTrigger
            render={
              <PopoverTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt`Warnings`}
                    className="relative flex size-9 cursor-pointer items-center justify-center rounded-lg text-warning-foreground outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&_svg]:size-[18px]"
                  />
                }
              />
            }
          >
            <TriangleAlertIcon />
          </TooltipTrigger>
          <TooltipPopup side="right">{gt`Warnings`}</TooltipPopup>
        </Tooltip>
        <PopoverPopup side="right" align="end" width="md" padding="compact">
          <AppWarnings />
        </PopoverPopup>
      </Popover>
    </div>
  );
}

export function AppRail() {
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { environments } = useEnvironments();
  // Builds without an update feed (unsigned Mac builds, the browser) have nothing to offer.
  const desktopUpdateState = useDesktopUpdateState();
  const desktopUpdatesEnabled = desktopUpdateState?.enabled === true;
  const router = useRouter();
  const gt = useGT();
  const m = useMessages();
  const [hiddenEntries, setHiddenEntries] = useHiddenNavigationEntries();
  const needsYou = useNeedsYouCounts();
  const threadsDetail = [
    needsYou.needsYou === 1
      ? gt`1 needs you`
      : needsYou.needsYou > 1
        ? gt`${{ count: needsYou.needsYou }} need you`
        : null,
    needsYou.unread > 0 ? gt`${{ count: needsYou.unread }} unread` : null,
  ]
    .filter(Boolean)
    .join(", ");
  // The same choice as Settings → Sidebar → Navigation entries, offered where the entries are.
  const showEntriesMenu = async (event: MouseEvent) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    const clicked = await api.contextMenu.show(
      OPTIONAL_NAVIGATION_ENTRIES.map((entry) => ({
        id: entry,
        label: m(NAVIGATION_ENTRY_LABELS[entry]),
        checked: !hiddenEntries.includes(entry),
      })),
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    const entry = OPTIONAL_NAVIGATION_ENTRIES.find((value) => value === clicked);
    if (!entry) return;
    setHiddenEntries((current) =>
      current.includes(entry) ? current.filter((value) => value !== entry) : [...current, entry],
    );
  };
  // Pages are split chunks. Load every rail destination once the app is idle so
  // switching pages never renders an empty frame while code downloads.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules idle-time preloading of the rail's route chunks
  useEffect(() => {
    const preload = () => {
      // Settings pages switch from the settings nav, not the rail, so load
      // them all: a missing chunk leaves the old page up while the new one loads.
      const settingsIds = Object.keys(router.routesById).filter((id) =>
        id.startsWith("/settings/"),
      );
      for (const id of [...RAIL_ROUTE_IDS, ...settingsIds]) {
        const route = router.routesById[id as keyof typeof router.routesById];
        if (route === undefined) continue;
        void Promise.resolve(router.loadRouteChunk(route)).catch(() => {});
      }
    };
    const idle = window.requestIdleCallback?.(preload) ?? window.setTimeout(preload, 1500);
    return () => {
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    };
  }, [router]);
  // Capabilities arrive after first paint. Keep the button while they are
  // unknown and drop it only once every environment has said no, so startup
  // never pops it in and pushes the rest of the rail down.
  const pullRequestsSupported =
    !hiddenEntries.includes("pullRequests") &&
    (environments.length === 0 ||
      environments.some(
        (environment) =>
          !environment.serverConfig ||
          environment.serverConfig.environment.capabilities.pullRequests === true,
      ));
  const issuesSupported =
    !hiddenEntries.includes("issues") &&
    (environments.length === 0 ||
      environments.some(
        (environment) =>
          !environment.serverConfig ||
          environment.serverConfig.environment.capabilities.issues === true,
      ));
  const page = pathname.startsWith("/settings")
    ? "settings"
    : pathname.startsWith("/skills")
      ? "skills"
      : pathname.startsWith("/usage")
        ? "usage"
        : pathname.startsWith("/pull-requests")
          ? "pull-requests"
          : pathname.startsWith("/issues")
            ? "issues"
            : "threads";
  return (
    // pl-px: the panel's 1px left border blends into the shell, so its visible
    // edge starts a pixel past the rail. Padding by the same pixel centers the
    // icons between the window edge and the panel as seen.
    <nav
      aria-label={gt`App`}
      data-app-sidebar=""
      data-app-rail=""
      onContextMenu={(event) => void showEntriesMenu(event)}
      className="relative z-20 flex h-[calc(100dvh-var(--app-topbar-height))] w-(--app-rail-width) shrink-0 flex-col items-center gap-1.5 bg-sidebar-shell py-(--app-rail-inset) pl-px [&_button]:[-webkit-app-region:no-drag]"
    >
      <RailButton
        label={threadsDetail ? gt`Threads, ${{ detail: threadsDetail }}` : gt`Threads`}
        active={page === "threads"}
        dot={threadsDetail !== ""}
        activeFill="[&_path:first-child]:fill-current"
        onClick={() => void navigateToMainApp()}
      >
        <MessagesSquareIcon />
      </RailButton>
      {pullRequestsSupported ? (
        <RailButton
          label={m(NAVIGATION_ENTRY_LABELS.pullRequests)}
          active={page === "pull-requests"}
          activeFill="[&_circle]:fill-current"
          onClick={() =>
            void navigate({ to: "/pull-requests", search: readPullRequestListPreferences() })
          }
        >
          <PullRequestGlyph.pullRequest />
        </RailButton>
      ) : null}
      {issuesSupported ? (
        <RailButton
          label={m(NAVIGATION_ENTRY_LABELS.issues)}
          active={page === "issues"}
          activeFill="[&_path]:fill-current [&_circle]:fill-current"
          onClick={() => void navigate({ to: "/issues", search: readIssueListPreferences() })}
        >
          {page === "issues" ? <Icon iconNode={issueFilled} /> : <IssueGlyph.issue />}
        </RailButton>
      ) : null}
      {hiddenEntries.includes("usage") ? null : (
        <RailButton
          label={m(NAVIGATION_ENTRY_LABELS.usage)}
          active={page === "usage"}
          activeFill="[&_rect]:fill-current"
          onClick={() => void navigate({ to: "/usage" })}
        >
          <ChartColumnBigIcon />
        </RailButton>
      )}
      <RailButton
        label={gt`Skills`}
        active={page === "skills"}
        activeFill="[&_[data-fill]]:fill-current [&_[data-text]]:opacity-0"
        // The Skills route is typed once it lands; href keeps this independent of it.
        onClick={() => void router.navigate({ href: "/skills" })}
      >
        <SkillsIcon />
      </RailButton>
      <div className="flex-1" />
      <RailWarnings />
      {/* Maintainer builds (set at build time) move the fork onto upstream.
          Others get the fork's releases: the built-in updater where there is
          a feed (Windows), else an install chat (unsigned Mac builds). */}
      {import.meta.env.VITE_T3_FORK_MAINTAINER === "1" ? (
        <ForkUpdateRailButton source="upstream" />
      ) : desktopUpdatesEnabled ? (
        <ul>
          <SidebarUpdatePill />
        </ul>
      ) : desktopUpdateState && isMacPlatform(navigator.platform) ? (
        <ForkUpdateRailButton source="release" />
      ) : null}
      <RailButton
        label={gt`Settings`}
        active={page === "settings"}
        activeFill="[&_path]:fill-current"
        onClick={() => void navigate({ to: "/settings" })}
      >
        <Icon iconNode={settingsGear} />
      </RailButton>
    </nav>
  );
}
