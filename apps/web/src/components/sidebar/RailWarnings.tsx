import { useGT } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";

import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { shouldShowArm64IntelBuildWarning } from "../desktopUpdate.logic";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { HostPressureDetails, useHostPressureWarning } from "./SidebarHostPressureWarning";
import { SidebarUpdateArchitectureWarning } from "./SidebarUpdatePill";

/**
 * Personal build: warnings about the whole app (a machine under load, a build for the wrong
 * chip) sit behind one rail icon on every page, not in the thread list's footer.
 */
export function RailWarnings() {
  const gt = useGT();
  const hostPressure = useHostPressureWarning();
  const wrongBuild = shouldShowArm64IntelBuildWarning(useDesktopUpdateState());
  if (hostPressure === null && !wrongBuild) return null;
  const title = hostPressure?.title ?? gt`Intel build on Apple Silicon`;
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <button
                  type="button"
                  aria-label={title}
                  className="relative flex size-9 cursor-pointer items-center justify-center rounded-lg text-warning-foreground outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-row-active [&_svg]:size-[18px]"
                />
              }
            />
          }
        >
          <TriangleAlertIcon />
        </TooltipTrigger>
        <TooltipPopup side="right">{title}</TooltipPopup>
      </Tooltip>
      <PopoverPopup side="right" align="end" sideOffset={8} width="md">
        <div className="flex flex-col gap-3">
          {wrongBuild ? <SidebarUpdateArchitectureWarning /> : null}
          {hostPressure === null ? null : (
            <div>
              <HostPressureDetails warning={hostPressure} />
            </div>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
