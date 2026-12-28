// oxlint-disable effecttsgo/node-builtin-import -- Small synchronous lookups inside an IPC handler.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HostProcess from "@t3tools/shared/HostProcess";

import * as DesktopAssets from "../../app/DesktopAssets.ts";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { SET_DOCK_PALETTE_ICON_CHANNEL } from "../channels.ts";
import { prepareWindowsPaletteIcon } from "./windowsPaletteIcon.ts";

// Personal build: the app icon follows the selected theme: the Dock on macOS,
// each window's icon (what the taskbar shows) on Windows and Linux. Built-in
// icons are bundled as resources/palette-icons/<id>.png, a theme with a photo or
// a custom icon sends it as a PNG data URL, and anything else falls back to the app's icon.
const PaletteId = Schema.String.check(Schema.isPattern(/^[a-z0-9]{1,32}$/));
const IconDataUrl = Schema.String.check(
  Schema.isPattern(/^data:image\/png;base64,[A-Za-z0-9+/=]{1,4000000}$/),
);
const DockIcon = Schema.Union([PaletteId, IconDataUrl]);

// A custom icon is written to disk so the bundle (Finder) icon can use it too.
function resolveIconPath(icon: string): string {
  if (!icon.startsWith("data:")) {
    return NodePath.join(process.resourcesPath, "palette-icons", `${icon}.png`);
  }
  // Named by content, since the bundle icon is only re-applied when the path changes.
  const bytes = Buffer.from(icon.slice(icon.indexOf(",") + 1), "base64");
  const hash = NodeCrypto.createHash("sha256").update(bytes).digest("hex").slice(0, 12);
  const directory = Electron.app.getPath("userData");
  const path = NodePath.join(directory, `theme-dock-icon-${hash}.png`);
  if (!NodeFS.existsSync(path)) {
    for (const name of NodeFS.readdirSync(directory)) {
      if (name.startsWith("theme-dock-icon-")) NodeFS.rmSync(NodePath.join(directory, name));
    }
    NodeFS.writeFileSync(path, bytes);
  }
  return path;
}

export const installDockPaletteIcon = Effect.fn("desktop.ipc.installDockPaletteIcon")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const platform = yield* HostProcess.Platform;
  const iconPaths = yield* (yield* DesktopAssets.DesktopAssets).iconPaths;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  // The icon windows opened later should get too; null keeps the default.
  let windowIcon: Electron.NativeImage | null = null;
  let windowAppDetails: Electron.AppDetailsOptions | null = null;
  const applyWindowIcon = (window: Electron.BrowserWindow) => {
    if (window.isDestroyed()) return;
    if (windowIcon) window.setIcon(windowIcon);
    if (windowAppDetails) window.setAppDetails(windowAppDetails);
  };
  if (platform !== "darwin") {
    Electron.app.on("browser-window-created", (_event, window) => {
      applyWindowIcon(window);
    });
  }
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SET_DOCK_PALETTE_ICON_CHANNEL,
      payload: DockIcon,
      result: Schema.Void,
      handler: (palette) =>
        Effect.sync(() => {
          const iconPath = resolveIconPath(palette);
          if (platform !== "darwin") {
            const fallbackPath = Option.getOrNull(
              platform === "win32" ? iconPaths.ico : iconPaths.png,
            );
            const path = NodeFS.existsSync(iconPath) ? iconPath : fallbackPath;
            if (path === null) return;
            const image = Electron.nativeImage.createFromPath(path);
            if (image.isEmpty()) return;
            windowIcon = image;
            if (platform === "win32") {
              windowAppDetails = prepareWindowsPaletteIcon({
                image,
                iconPath: path,
                appId: environment.appUserModelId,
                displayName: environment.displayName,
                executablePath: Electron.app.getPath("exe"),
                userDataDirectory: Electron.app.getPath("userData"),
                appDataDirectory: environment.appDataDirectory,
                isPackaged: environment.isPackaged,
              });
            }
            for (const window of Electron.BrowserWindow.getAllWindows()) {
              applyWindowIcon(window);
            }
            return;
          }
          if (!Electron.app.dock) return;
          const fallbackPath = NodePath.join(process.resourcesPath, "icon.icns");
          const path = NodeFS.existsSync(iconPath) ? iconPath : fallbackPath;
          const image = Electron.nativeImage.createFromPath(path);
          if (!image.isEmpty()) Electron.app.dock.setIcon(image);
          persistBundleIcon(path);
        }),
    }),
  );
});

// The Dock shows the app bundle's own icon while the app is closed, so the
// palette icon is also set as the bundle's custom Finder icon. Skipped when
// the same icon was already applied, so launches stay quick. An update replaces
// the bundle and its "Icon\r" file, so the marker only counts while that exists.
let lastBundleIcon: string | null = null;
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
function persistBundleIcon(iconPath: string): void {
  if (!Electron.app.isPackaged || lastBundleIcon === iconPath) return;
  const execPath = process.execPath;
  const appIndex = execPath.indexOf(".app/");
  if (appIndex === -1) return;
  const appPath = execPath.slice(0, appIndex + 4);
  const markerPath = NodePath.join(Electron.app.getPath("userData"), "mine-bundle-icon.txt");
  try {
    if (
      NodeFS.readFileSync(markerPath, "utf8") === iconPath &&
      NodeFS.existsSync(NodePath.join(appPath, "Icon\r"))
    ) {
      lastBundleIcon = iconPath;
      return;
    }
  } catch {
    // No marker yet.
  }
  lastBundleIcon = iconPath;
  const script = `ObjC.import("AppKit");
const image = $.NSImage.alloc.initWithContentsOfFile(${JSON.stringify(iconPath)});
$.NSWorkspace.sharedWorkspace.setIconForFileOptions(image, ${JSON.stringify(appPath)}, 0);`;
  // setIcon reports false rather than throwing when macOS blocks the write
  // (Privacy & Security > App Management), so only a "true" marks it applied;
  // anything else retries on the next launch or palette change.
  NodeChildProcess.execFile(
    "/usr/bin/osascript",
    ["-l", "JavaScript", "-e", script],
    (error, stdout) => {
      if (error === null && stdout.trim() === "true") {
        NodeFS.writeFile(markerPath, iconPath, () => {});
        // The Dock keeps the icon it read last, so a closed app showed the theme
        // before this one. Re-registering the app tells it the icon changed.
        NodeChildProcess.execFile("/usr/bin/touch", [appPath], () => {
          NodeChildProcess.execFile(LSREGISTER, ["-f", appPath], () => {});
        });
      } else if (lastBundleIcon === iconPath) {
        lastBundleIcon = null;
      }
    },
  );
}
