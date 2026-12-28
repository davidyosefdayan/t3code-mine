// Personal build: the lightbox's film strip of every image and video in the chat, and the
// loading of media listed from the chat, which carries an asset instead of a URL.
import { useGT } from "gt-react";
import { PlayIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useAssetUrlState } from "../../assets/assetUrls";
import { cn } from "~/lib/utils";
import type { ExpandedImageItem } from "./ExpandedImagePreview";
import type { EditedImage } from "./ImageAnnotationOverlay";

/** The loadable URL for an item; an asset is signed only once something shows it. */
export function useExpandedImageSrc(item: ExpandedImageItem | null) {
  const asset = item !== null && item.src === null ? item.actionsSource?.asset : undefined;
  const assetUrl = useAssetUrlState(asset?.environmentId ?? null, asset?.resource ?? null);
  if (item === null) return { src: null, failed: false };
  if (!asset) return { src: item.src, failed: item.src === null };
  return {
    src: assetUrl._tag === "Success" ? assetUrl.url + (item.srcFragment ?? "") : null,
    failed: assetUrl._tag === "Failure",
  };
}

function FilmStripThumb({
  item,
  index,
  active,
  disabled,
  onSelect,
}: {
  item: ExpandedImageItem;
  index: number;
  active: boolean;
  disabled: boolean;
  onSelect: (index: number) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  // Off-screen thumbnails stay empty, so a long chat signs and loads only what the strip shows.
  const [visible, setVisible] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- IntersectionObserver that loads a thumbnail once it scrolls into view
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setVisible(true);
        observer.disconnect();
      },
      { root: element.parentElement, rootMargin: "0px 240px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const isVideo = item.type === "video";
  const { src } = useExpandedImageSrc(visible && !isVideo ? item : null);
  return (
    <button
      ref={ref}
      type="button"
      data-index={index}
      aria-label={`${item.name} (${index + 1})`}
      aria-current={active || undefined}
      disabled={disabled}
      onClick={() => onSelect(index)}
      className={cn(
        "relative size-14 shrink-0 overflow-hidden rounded-md bg-white/8 outline-none transition-[opacity,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-white/70",
        active
          ? "opacity-100 ring-2 ring-white"
          : "opacity-45 hover:opacity-85 ring-1 ring-white/10",
      )}
    >
      {isVideo ? (
        <span className="flex size-full items-center justify-center text-white/80">
          <PlayIcon className="size-5 fill-current" aria-hidden="true" />
        </span>
      ) : src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className="size-full object-cover"
        />
      ) : null}
    </button>
  );
}

export function ExpandedImageFilmStrip({
  images,
  index,
  editedImages,
  locked,
  onSelect,
}: {
  readonly images: ReadonlyArray<ExpandedImageItem>;
  readonly index: number;
  readonly editedImages: Readonly<Record<number, EditedImage>>;
  /** Unsaved drawing keeps the current image. */
  readonly locked: boolean;
  readonly onSelect: (index: number) => void;
}) {
  const gt = useGT();
  const stripRef = useRef<HTMLDivElement>(null);
  // Keeps the current thumbnail centered; the first placement is instant.
  const placed = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the film strip DOM node to center the current thumbnail
  useEffect(() => {
    const strip = stripRef.current;
    const thumb = strip?.querySelector<HTMLElement>(`[data-index="${index}"]`);
    if (!strip || !thumb) return;
    strip.scrollTo({
      left: thumb.offsetLeft - (strip.clientWidth - thumb.offsetWidth) / 2,
      behavior: placed.current ? "smooth" : "instant",
    });
    placed.current = true;
  }, [index]);
  return (
    <div
      ref={stripRef}
      role="group"
      aria-label={gt`Media in this chat`}
      className="relative mx-auto flex max-w-full shrink-0 gap-2 overflow-x-auto overscroll-contain p-1.5 [scrollbar-width:none]"
    >
      {images.map((thumb, thumbIndex) => {
        const edited = editedImages[thumbIndex];
        return (
          <FilmStripThumb
            // oxlint-disable-next-line react/no-array-index-key -- the gallery is fixed while open
            key={thumbIndex}
            item={edited ? { ...thumb, src: edited.src } : thumb}
            index={thumbIndex}
            active={thumbIndex === index}
            disabled={locked && thumbIndex !== index}
            onSelect={onSelect}
          />
        );
      })}
    </div>
  );
}
