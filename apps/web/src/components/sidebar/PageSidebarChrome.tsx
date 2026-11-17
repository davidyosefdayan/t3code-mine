import { useGT } from "gt-react";
import { memo } from "react";

import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import {
  resolveEnvironmentIdentificationPillLabel,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { Badge } from "../ui/badge";
import { SidebarFooter, SidebarMenu, SidebarTrigger } from "../ui/sidebar";
import { SidebarHostPressureWarning } from "./SidebarHostPressureWarning";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarUpdateArchitectureWarning } from "./SidebarUpdatePill";

// Personal build: replaces upstream's SidebarChrome header and footer. The app name, history
// buttons, and page links live in the top bar and app rail, so every page sidebar is titled
// with its page. No stage artwork; dev and nightly builds can still be marked with the pill.
export const PageSidebarHeader = memo(function PageSidebarHeader({
  isElectron,
  title,
}: {
  isElectron: boolean;
  title: string;
}) {
  const stageLabel = useEnvironmentStageLabel();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const gt = useGT();
  const pillLabel =
    environmentIdentificationMode === "pill"
      ? resolveEnvironmentIdentificationPillLabel(stageLabel)
      : null;
  return (
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 pr-3 md:ps-4 md:pe-2",
        isElectron && "drag-region",
      )}
    >
      {/* Match the fixed control's inset and border compensation inside the sheet's safe area. */}
      <div className="relative top-[calc(var(--workspace-controls-top)-env(safe-area-inset-top))] z-10 ml-[calc(var(--workspace-controls-left)+1px-env(safe-area-inset-left))] flex shrink-0 items-center md:hidden">
        <SidebarTrigger
          variant="ghost"
          className="relative top-auto translate-y-0"
          aria-label={gt`Toggle main sidebar`}
        />
      </div>
      <h2 className="min-w-0 flex-1 truncate text-base font-semibold tracking-tight text-sidebar-foreground">
        {title}
      </h2>
      {pillLabel ? (
        <Badge data-environment-identification="pill" size="sm" variant="secondary">
          {pillLabel}
        </Badge>
      ) : null}
      <SidebarTrigger
        variant="ghost"
        className="relative top-auto z-10 hidden translate-y-0 md:inline-flex"
        aria-label={gt`Toggle main sidebar`}
      />
    </div>
  );
});

/** The thread list's footer: transient notices only, no space while empty. */
export const PageSidebarFooter = memo(function PageSidebarFooter() {
  return (
    <SidebarFooter className="[&:not(:has(>:not(:empty)))]:hidden">
      <SidebarMenu className="flex-row items-center">
        <SidebarThreadUndoNotice />
      </SidebarMenu>
      <div className="-mb-1 flex flex-col gap-2 empty:hidden">
        <SidebarHostPressureWarning />
        <SidebarProviderUpdatePill />
        <SidebarUpdateArchitectureWarning />
      </div>
    </SidebarFooter>
  );
});
