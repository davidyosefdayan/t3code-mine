import { MINE_THEMES } from "./mineThemes";
import {
  getCustomThemes,
  getThemeColorsForMode,
  subscribeToCustomThemes,
  type ThemeDefinition,
} from "./themePalette";

/**
 * Personal build: panels paint a pre-blurred, clamped photo (`--theme-panel-photo`): live
 * backdrop-filters made Chromium on macOS drop whole panels. Blur covers the whole photo, so the
 * frame gets an untinted blurred copy (`--theme-frame-photo`). Frosts are drawn ahead when idle.
 */
const PHOTO_VARIABLE = "--theme-background-image";
const PANEL_PHOTO_VARIABLE = "--theme-panel-photo";
const FRAME_PHOTO_VARIABLE = "--theme-frame-photo";
// The panel's blur is a fraction of the window, so it is redrawn once the window size settles.
const RESIZE_SETTLE_MS = 250;
const SETTINGS_SETTLE_MS = 60;
const PREPARE_DELAY_MS = 500;
const REDRAW_SCALE_CHANGE = 0.15;
// The frost is drawn small enough that its blur spans this many pixels: once blurred that far
// it scales up to the screen without visible loss, and drawing it takes a few milliseconds.
const BLUR_SOURCE_PX = 6;
const CACHE_SIZE = 64;

interface Look {
  readonly tint: string;
  readonly clamp: string;
  readonly blur: number;
}

interface Frost {
  readonly url: string;
  /** The blurred photo without the panels' tint and clamp; null when nothing is blurred. */
  readonly frameUrl: string | null;
  readonly coverScale: number;
  // Held so the decoded frost stays in the image cache and paints in the frame it is set.
  readonly image: HTMLImageElement;
}

interface Drawn {
  readonly photo: string;
  readonly look: string;
  readonly coverScale: number;
}

let drawn: Drawn | null = null;
let objectUrl: string | null = null;
let frameObjectUrl: string | null = null;
let generation = 0;
let prepareGeneration = 0;
// Bumped when the cache is cleared, so a frost drawn for the old window size is not kept.
let cacheEpoch = 0;
const cache = new Map<string, Frost>();

function lookKey(look: Look): string {
  return `${look.tint}|${look.clamp}|${look.blur}`;
}

function cacheKey(photo: string, look: string): string {
  return `${look}|${photo}`;
}

function isShown(url: string): boolean {
  return url === objectUrl || url === frameObjectUrl;
}

function revoke(entry: Frost): void {
  if (!isShown(entry.url)) URL.revokeObjectURL(entry.url);
  if (entry.frameUrl !== null && !isShown(entry.frameUrl)) URL.revokeObjectURL(entry.frameUrl);
}

function remember(key: string, entry: Frost) {
  cache.delete(key);
  cache.set(key, entry);
  for (const [oldKey, old] of cache) {
    if (cache.size <= CACHE_SIZE) break;
    cache.delete(oldKey);
    revoke(old);
  }
}

function clearCache(): void {
  cacheEpoch++;
  for (const entry of cache.values()) revoke(entry);
  cache.clear();
}

function photoUrl(root: HTMLElement): string | null {
  if (!("themeBackdrop" in root.dataset)) return null;
  const value = root.style.getPropertyValue(PHOTO_VARIABLE).trim();
  return /^url\("(.*)"\)$/s.exec(value)?.[1] ?? null;
}

function setVariable(name: string, url: string | null): void {
  const root = document.documentElement;
  if (url === null) root.style.removeProperty(name);
  else root.style.setProperty(name, `url("${url}")`);
}

function setPanelPhoto(frost: Pick<Frost, "url" | "frameUrl"> | null): void {
  const url = frost?.url ?? null;
  const frameUrl = frost?.frameUrl ?? null;
  setVariable(PANEL_PHOTO_VARIABLE, url);
  setVariable(FRAME_PHOTO_VARIABLE, frameUrl);
  const cachedUrls = new Set([...cache.values()].flatMap((entry) => [entry.url, entry.frameUrl]));
  for (const previous of [objectUrl, frameObjectUrl]) {
    if (previous !== null && previous !== url && previous !== frameUrl && !cachedUrls.has(previous))
      URL.revokeObjectURL(previous);
  }
  objectUrl = url;
  frameObjectUrl = frameUrl;
}

async function blobUrl(element: HTMLCanvasElement): Promise<string | null> {
  const blob = await new Promise<Blob | null>((resolve) =>
    element.toBlob(resolve, "image/jpeg", 0.92),
  );
  return blob === null ? null : URL.createObjectURL(blob);
}

function computedColor(value: string): string {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;visibility:hidden";
  probe.style.color = value;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

function readLook(): Look {
  const styles = getComputedStyle(document.documentElement);
  const blur = Number.parseFloat(styles.getPropertyValue("--panel-blur"));
  return {
    tint: computedColor("var(--theme-backdrop-tint)"),
    clamp: styles.getPropertyValue("--photo-clamp").trim(),
    blur: Number.isFinite(blur) ? blur : 24,
  };
}

/** The look another photo theme will have, read the way `--theme-backdrop-tint` mixes it. */
function lookOf(theme: ThemeDefinition, base: Look, dark: boolean): Look | null {
  const colors = getThemeColorsForMode(theme, dark ? "dark" : "light");
  if (!colors?.rail) return null;
  return {
    ...base,
    tint: computedColor(
      `color-mix(in srgb, ${colors.rail} var(--theme-backdrop-tint-mix), transparent)`,
    ),
  };
}

function coverScale(width: number, height: number): number {
  return Math.max(window.innerWidth / width, window.innerHeight / height);
}

function canvas(width: number, height: number) {
  const element = document.createElement("canvas");
  element.width = width;
  element.height = height;
  return { element, context: element.getContext("2d") };
}

/** The photo as `background-size: cover` shows it, tinted, blurred and clamped like the panels. */
async function drawPanelPhoto(url: string, look: Look): Promise<Frost | null> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const { naturalWidth: imageWidth, naturalHeight: imageHeight } = image;
  const scale = coverScale(imageWidth, imageHeight);
  // No more pixels than the screen shows of the photo, nor than the blur leaves visible.
  const resolution = Math.min(
    1,
    scale * window.devicePixelRatio,
    look.blur > 0 ? (BLUR_SOURCE_PX * scale) / look.blur : 1,
  );
  const width = Math.max(1, Math.round(imageWidth * resolution));
  const height = Math.max(1, Math.round(imageHeight * resolution));
  const blur = (look.blur * resolution) / scale;
  // Edge pixels are stretched past the photo so the blur does not fade its borders.
  const pad = Math.ceil(blur * 3);

  const base = canvas(width + pad * 2, height + pad * 2);
  const output = canvas(width, height);
  const frameOutput = canvas(width, height);
  if (base.context === null || output.context === null || frameOutput.context === null) return null;
  const draw = base.context;
  draw.imageSmoothingQuality = "high";
  draw.drawImage(image, pad, pad, width, height);
  if (pad > 0) {
    const right = imageWidth - 1;
    const bottom = imageHeight - 1;
    draw.drawImage(image, 0, 0, 1, imageHeight, 0, pad, pad, height);
    draw.drawImage(image, right, 0, 1, imageHeight, pad + width, pad, pad, height);
    draw.drawImage(image, 0, 0, imageWidth, 1, pad, 0, width, pad);
    draw.drawImage(image, 0, bottom, imageWidth, 1, pad, pad + height, width, pad);
    draw.drawImage(image, 0, 0, 1, 1, 0, 0, pad, pad);
    draw.drawImage(image, right, 0, 1, 1, pad + width, 0, pad, pad);
    draw.drawImage(image, 0, bottom, 1, 1, 0, pad + height, pad, pad);
    draw.drawImage(image, right, bottom, 1, 1, pad + width, pad + height, pad, pad);
  }
  // The frame's copy is blurred before the tint goes on; the frame paints its own tint.
  let frameUrl: string | null = null;
  if (look.blur > 0) {
    frameOutput.context.filter = `blur(${blur}px)`;
    frameOutput.context.drawImage(base.element, -pad, -pad);
    frameUrl = await blobUrl(frameOutput.element);
  }
  draw.fillStyle = look.tint;
  draw.fillRect(0, 0, width + pad * 2, height + pad * 2);

  output.context.filter = `blur(${blur}px) ${look.clamp}`;
  output.context.drawImage(base.element, -pad, -pad);
  const frostUrl = await blobUrl(output.element);
  if (frostUrl === null) {
    if (frameUrl !== null) URL.revokeObjectURL(frameUrl);
    return null;
  }
  const frost = new Image();
  frost.src = frostUrl;
  try {
    await frost.decode();
    if (frameUrl !== null) {
      const framePhoto = new Image();
      framePhoto.src = frameUrl;
      await framePhoto.decode();
    }
  } catch (cause) {
    URL.revokeObjectURL(frostUrl);
    if (frameUrl !== null) URL.revokeObjectURL(frameUrl);
    throw cause;
  }
  return { url: frostUrl, frameUrl, coverScale: scale, image: frost };
}

/** Shows a drawn frost at once. False when it still has to be drawn. */
function showCached(photo: string, key: string): boolean {
  const hit = cache.get(cacheKey(photo, key));
  if (!hit) return false;
  generation++;
  drawn = { photo, look: key, coverScale: hit.coverScale };
  setPanelPhoto(hit);
  return true;
}

function refresh(force = false): void {
  const photo = photoUrl(document.documentElement);
  if (photo === null) {
    generation++;
    drawn = null;
    setPanelPhoto(null);
    return;
  }
  const look = readLook();
  const key = lookKey(look);
  if (!force && drawn?.photo === photo && drawn.look === key) return;
  // A forced redraw follows a resize, which leaves every drawn frost the wrong size.
  if (force) clearCache();
  if (showCached(photo, key)) return;
  // The previous frost stays until this one is ready: the plain photo would show through as
  // an unblurred hole for the moment it takes to draw.
  drawn = { photo, look: key, coverScale: drawn?.coverScale ?? 0 };
  const current = ++generation;
  const epoch = cacheEpoch;
  drawPanelPhoto(photo, look).then(
    (result) => {
      if (result === null) return;
      if (epoch === cacheEpoch) remember(cacheKey(photo, key), result);
      if (current !== generation) {
        if (epoch !== cacheEpoch) revoke(result);
        return;
      }
      drawn = { photo, look: key, coverScale: result.coverScale };
      setPanelPhoto(result);
    },
    () => {
      if (current === generation) drawn = null;
    },
  );
}

function idle(): Promise<void> {
  return new Promise((resolve) => {
    if ("requestIdleCallback" in window) window.requestIdleCallback(() => resolve());
    else setTimeout(resolve, 50);
  });
}

/** Draws every photo theme's frost for the current mode, blur and window, one per idle slot. */
async function prepareFrosts(): Promise<void> {
  const current = ++prepareGeneration;
  const base = readLook();
  const dark = document.documentElement.classList.contains("dark");
  const themes = [...MINE_THEMES, ...getCustomThemes()];
  for (const theme of themes) {
    const photo = theme.backdrop;
    if (!photo) continue;
    const look = lookOf(theme, base, dark);
    if (look === null) continue;
    const key = cacheKey(photo, lookKey(look));
    if (cache.has(key)) continue;
    await idle();
    if (current !== prepareGeneration) return;
    const epoch = cacheEpoch;
    const frost = await drawPanelPhoto(photo, look).catch(() => null);
    if (frost) {
      if (epoch === cacheEpoch) remember(key, frost);
      else revoke(frost);
    }
    if (current !== prepareGeneration) return;
  }
}

export function startThemePanelPhoto(): () => void {
  if (typeof document === "undefined") return () => {};
  const root = document.documentElement;
  // The theme writes the photo, tint and mode onto the root; inputs are read only when it changes.
  let lastAttributes = "";
  let settle: ReturnType<typeof setTimeout> | undefined;
  let prepare: ReturnType<typeof setTimeout> | undefined;
  const schedulePrepare = () => {
    clearTimeout(prepare);
    prepare = setTimeout(() => void prepareFrosts(), PREPARE_DELAY_MS);
  };
  const schedule = (delay: number, force = false) => {
    clearTimeout(settle);
    settle = setTimeout(() => {
      refresh(force);
      schedulePrepare();
    }, delay);
  };
  const observer = new MutationObserver(() => {
    const attributes = `${root.getAttribute("style") ?? ""}|${root.className}|${"themeBackdrop" in root.dataset}`;
    if (attributes === lastAttributes) return;
    lastAttributes = attributes;
    // A theme switch lands in the same frame when its frost is ready; a slider drag settles first.
    const photo = photoUrl(root);
    if (photo !== null && photo !== drawn?.photo && showCached(photo, lookKey(readLook()))) {
      clearTimeout(settle);
      schedulePrepare();
      return;
    }
    schedule(SETTINGS_SETTLE_MS);
  });
  observer.observe(root, {
    attributes: true,
    attributeFilter: ["style", "class", "data-theme-backdrop"],
  });
  const onResize = () => {
    clearTimeout(settle);
    settle = setTimeout(() => {
      const shown = drawn;
      if (shown === null || shown.coverScale === 0) return refresh();
      const image = new Image();
      image.src = shown.photo;
      // Same scale change for any photo size, so the photo's ratio is read from the cached image.
      void image.decode().then(() => {
        const next = coverScale(image.naturalWidth, image.naturalHeight);
        if (Math.abs(Math.log(next / shown.coverScale)) > REDRAW_SCALE_CHANGE) {
          refresh(true);
          schedulePrepare();
        }
      });
    }, RESIZE_SETTLE_MS);
  };
  window.addEventListener("resize", onResize);
  const unsubscribeThemes = subscribeToCustomThemes(schedulePrepare);
  refresh();
  schedulePrepare();
  return () => {
    observer.disconnect();
    unsubscribeThemes();
    window.removeEventListener("resize", onResize);
    clearTimeout(settle);
    clearTimeout(prepare);
    generation++;
    prepareGeneration++;
    drawn = null;
    setPanelPhoto(null);
    clearCache();
  };
}
