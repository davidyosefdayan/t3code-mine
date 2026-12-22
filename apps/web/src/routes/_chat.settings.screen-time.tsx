import { createFileRoute } from "@tanstack/react-router";
import { ScreenTimeSettingsPanel } from "../screenTime/ScreenTimeSettingsPanel";

export const Route = createFileRoute("/_chat/settings/screen-time")({
  component: ScreenTimeSettingsPanel,
});
