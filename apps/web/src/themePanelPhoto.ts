/**
 * Personal build: the frosted photo behind the list, chat and panel sheets, drawn once into
 * `--theme-panel-photo`. Window-sized live backdrop-filters made Chromium on macOS drop whole
 * panels for a frame, so panels paint their tint over this pre-blurred, clamped image instead.
 */
const PHOTO_VARIABLE = "--theme-background-image";
const PANEL_PHOTO_VARIABLE = "--theme-panel-photo";
// The panel's blur is a fraction of the window, so it is redrawn once the window size settles.
const RESIZE_SETTLE_MS = 250;
const SETTINGS_SETTLE_MS = 60;
const REDRAW_SCALE_CHANGE = 0.15;

interface Drawn {
  readonly photo: string;
  readonly look: string;
  readonly coverScale: number;
}

let drawn: Drawn | null = null;
let objectUrl: string | null = null;
let generation = 0;

function photoUrl(root: HTMLElement): string | null {
  if (!("themeBackdrop" in root.dataset)) return null;
  const value = root.style.getPropertyValue(PHOTO_VARIABLE).trim();
  return /^url\("(.*)"\)$/s.exec(value)?.[1] ?? null;
}

function setPanelPhoto(url: string | null): void {
  const root = document.documentElement;
  if (url === null) root.style.removeProperty(PANEL_PHOTO_VARIABLE);
  else root.style.setProperty(PANEL_PHOTO_VARIABLE, `url("${url}")`);
  if (objectUrl !== null && objectUrl !== url) URL.revokeObjectURL(objectUrl);
  objectUrl = url;
}

function readLook(): { tint: string; clamp: string; blur: number } {
  const root = document.documentElement;
  const styles = getComputedStyle(root);
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;visibility:hidden;color:var(--theme-backdrop-tint)";
  document.body.append(probe);
  const tint = getComputedStyle(probe).color;
  probe.remove();
  const blur = Number.parseFloat(styles.getPropertyValue("--panel-blur"));
  return {
    tint,
    clamp: styles.getPropertyValue("--photo-clamp").trim(),
    blur: Number.isFinite(blur) ? blur : 24,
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
async function drawPanelPhoto(url: string, look: ReturnType<typeof readLook>) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const { naturalWidth: imageWidth, naturalHeight: imageHeight } = image;
  const scale = coverScale(imageWidth, imageHeight);
  // No more pixels than the screen shows of the photo.
  const resolution = Math.min(1, scale * window.devicePixelRatio);
  const width = Math.max(1, Math.round(imageWidth * resolution));
  const height = Math.max(1, Math.round(imageHeight * resolution));
  const blur = (look.blur * resolution) / scale;
  // Edge pixels are stretched past the photo so the blur does not fade its borders.
  const pad = Math.ceil(blur * 3);

  const base = canvas(width + pad * 2, height + pad * 2);
  const output = canvas(width, height);
  if (base.context === null || output.context === null) return null;
  const draw = base.context;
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
  draw.fillStyle = look.tint;
  draw.fillRect(0, 0, width + pad * 2, height + pad * 2);

  output.context.filter = `blur(${blur}px) ${look.clamp}`;
  output.context.drawImage(base.element, -pad, -pad);
  const blob = await new Promise<Blob | null>((resolve) =>
    output.element.toBlob(resolve, "image/jpeg", 0.92),
  );
  if (blob === null) return null;
  return { url: URL.createObjectURL(blob), coverScale: scale };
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
  const lookKey = JSON.stringify(look);
  if (!force && drawn?.photo === photo && drawn.look === lookKey) return;
  // Another photo's frost must not show under this one while it draws; the plain photo does.
  if (drawn?.photo !== photo) setPanelPhoto(null);
  drawn = { photo, look: lookKey, coverScale: drawn?.coverScale ?? 0 };
  const current = ++generation;
  drawPanelPhoto(photo, look).then(
    (result) => {
      if (current !== generation) {
        if (result) URL.revokeObjectURL(result.url);
        return;
      }
      if (result === null) return;
      drawn = { photo, look: lookKey, coverScale: result.coverScale };
      setPanelPhoto(result.url);
    },
    () => {
      if (current === generation) drawn = null;
    },
  );
}

export function startThemePanelPhoto(): () => void {
  if (typeof document === "undefined") return () => {};
  const root = document.documentElement;
  // The theme writes the photo, tint and mode onto the root; inputs are read only when it changes.
  let lastAttributes = "";
  let settle: ReturnType<typeof setTimeout> | undefined;
  const schedule = (delay: number, force = false) => {
    clearTimeout(settle);
    settle = setTimeout(() => refresh(force), delay);
  };
  const observer = new MutationObserver(() => {
    const attributes = `${root.getAttribute("style") ?? ""}|${root.className}|${"themeBackdrop" in root.dataset}`;
    if (attributes === lastAttributes) return;
    lastAttributes = attributes;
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
        if (Math.abs(Math.log(next / shown.coverScale)) > REDRAW_SCALE_CHANGE) refresh(true);
      });
    }, RESIZE_SETTLE_MS);
  };
  window.addEventListener("resize", onResize);
  refresh();
  return () => {
    observer.disconnect();
    window.removeEventListener("resize", onResize);
    clearTimeout(settle);
    generation++;
    drawn = null;
    setPanelPhoto(null);
  };
}
