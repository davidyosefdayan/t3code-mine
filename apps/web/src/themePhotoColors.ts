import "culori/css";
import { clampRgb, converter, formatHex } from "culori/fn";

import { buildMineThemeColors, counterpartSeed, mineThemeSeedOf } from "./mineThemes";
import {
  getCustomThemes,
  getThemeColorsForMode,
  getThemeModes,
  type ThemeAppearance,
  type ThemeColors,
  updateCustomTheme,
} from "./themePalette";

// Personal build: a photo theme's rail and accent, read from its photo the way the
// built-in photo themes' colors were picked: the rail in the photo's main tone, the
// accent in its most vivid color.
const toOklab = converter("oklab");
const toOklch = converter("oklch");
const toRgb = converter("rgb");

const HUE_BINS = 12;
const MIN_CHROMA = 0.04;
/** A hue must cover this share of the photo to count, so a few stray pixels never win. */
const MIN_HUE_SHARE = 0.03;
/** Below this share the photo's main hue is too weak to tint the rail; the overall tone is used. */
const MIN_RAIL_SHARE = 0.2;
const MIN_ACCENT_CHROMA = 0.1;
/** A muted photo's accent: its own cast, strengthened only this far, so snow reads slate, not blue. */
const MUTED_ACCENT_LIGHTNESS = 0.6;
const MAX_MUTED_ACCENT_CHROMA = 0.06;

type Lab = { l: number; a: number; b: number };

export type PhotoThemeSeed = Readonly<{ rail: string; accent: string }>;

function meanOf(samples: ReadonlyArray<Lab>): Lab {
  let l = 0;
  let a = 0;
  let b = 0;
  for (const sample of samples) {
    l += sample.l;
    a += sample.a;
    b += sample.b;
  }
  return { l: l / samples.length, a: a / samples.length, b: b / samples.length };
}

function chromaOf(sample: Lab): number {
  return Math.hypot(sample.a, sample.b);
}

function hexOf(sample: Lab): string {
  return formatHex(clampRgb(toRgb({ mode: "oklab", ...sample }))) ?? "#000000";
}

/** Reads RGBA pixels (a small downscale of the photo). Null when every pixel is transparent. */
export function photoThemeSeed(pixels: Uint8ClampedArray): PhotoThemeSeed | null {
  const all: Lab[] = [];
  const bins: Lab[][] = Array.from({ length: HUE_BINS }, () => []);
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    if ((pixels[index + 3] ?? 0) < 128) continue;
    const { l, a, b } = toOklab({
      mode: "rgb",
      r: (pixels[index] ?? 0) / 255,
      g: (pixels[index + 1] ?? 0) / 255,
      b: (pixels[index + 2] ?? 0) / 255,
    });
    const sample = { l, a, b };
    all.push(sample);
    if (chromaOf(sample) < MIN_CHROMA) continue;
    const turn = (Math.atan2(b, a) / (2 * Math.PI) + 1) % 1;
    bins[Math.floor(turn * HUE_BINS) % HUE_BINS]?.push(sample);
  }
  if (all.length === 0) return null;

  const hues = bins.filter((bin) => bin.length >= all.length * MIN_HUE_SHARE);
  const main = [...hues].sort((x, y) => y.length - x.length)[0];
  const rail = hexOf(meanOf(main && main.length >= all.length * MIN_RAIL_SHARE ? main : all));

  const vividness = (bin: ReadonlyArray<Lab>) =>
    bin.reduce((total, sample) => total + chromaOf(sample), 0) / bin.length;
  const vivid = [...hues].sort((x, y) => vividness(y) - vividness(x))[0];
  if (!vivid) {
    const { c = 0, h = 0 } = toOklch({ mode: "oklab", ...meanOf(all) });
    const accent = { l: MUTED_ACCENT_LIGHTNESS, c: Math.min(c * 3, MAX_MUTED_ACCENT_CHROMA), h };
    return { rail, accent: formatHex(clampRgb(toRgb({ mode: "oklch", ...accent }))) ?? rail };
  }
  const { l = 0, c = 0, h = 0 } = toOklch({ mode: "oklab", ...meanOf(vivid) });
  const accent = formatHex(
    clampRgb(toRgb({ mode: "oklch", l, c: Math.max(c, MIN_ACCENT_CHROMA), h })),
  );
  return { rail, accent: accent ?? rail };
}

const SAMPLE_SIDE = 48;

export function sampleSeed(source: CanvasImageSource): PhotoThemeSeed | null {
  const sample = document.createElement("canvas");
  sample.width = SAMPLE_SIDE;
  sample.height = SAMPLE_SIDE;
  const context = sample.getContext("2d");
  if (!context) return null;
  context.drawImage(source, 0, 0, SAMPLE_SIDE, SAMPLE_SIDE);
  return photoThemeSeed(context.getImageData(0, 0, SAMPLE_SIDE, SAMPLE_SIDE).data);
}

/** The colors of a photo already on a theme, which keeps no sample of its own. */
export async function photoSeedOf(photo: string): Promise<PhotoThemeSeed | null> {
  // An image, not fetch: the desktop app's content policy blocks fetching data URLs.
  const image = new Image();
  image.src = photo;
  await image.decode();
  return sampleSeed(image);
}

/** One side of a theme recolored from its photo: the photo's rail and accent, the rest kept. */
export function photoColorsFor(
  colors: ThemeColors,
  appearance: ThemeAppearance,
  seed: PhotoThemeSeed,
): ThemeColors {
  const picked = counterpartSeed({ rail: seed.rail, accent: seed.accent }, appearance);
  return buildMineThemeColors(
    {
      ...mineThemeSeedOf(colors, appearance),
      chip: undefined,
      rail: picked.rail,
      accent: picked.accent,
    },
    appearance,
  );
}

const RECOLORED_KEY = "t3code:themes:photo-colors-fixed:v1";

/**
 * Once per device: "Create theme" used to keep the starting theme's colors on the side not
 * shown when "Use its colors" was pressed, so every photo theme made then shared one light side.
 */
export async function recolorPhotoThemesOnce(): Promise<boolean> {
  if (typeof window === "undefined" || window.localStorage.getItem(RECOLORED_KEY) !== null) {
    return false;
  }
  let changed = false;
  for (const theme of getCustomThemes()) {
    if (!theme.backdrop) continue;
    const seed = await photoSeedOf(theme.backdrop).catch(() => null);
    if (!seed) continue;
    const variants: Partial<Record<ThemeAppearance, ThemeColors>> = {};
    for (const mode of getThemeModes(theme)) {
      if (mode === theme.appearance) continue;
      variants[mode] = photoColorsFor(
        getThemeColorsForMode(theme, mode) ?? theme.colors,
        mode,
        seed,
      );
    }
    updateCustomTheme({
      ...theme,
      colors: photoColorsFor(theme.colors, theme.appearance, seed),
      ...(Object.keys(variants).length > 0 ? { variants: { ...theme.variants, ...variants } } : {}),
    });
    changed = true;
  }
  window.localStorage.setItem(RECOLORED_KEY, "1");
  return changed;
}
