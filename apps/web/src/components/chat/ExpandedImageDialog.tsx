import {
  memo,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { flushSync } from "react-dom";
import { useGT } from "gt-react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ImageIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  PlayIcon,
  TextIcon,
  XIcon,
} from "lucide-react";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import {
  type ExpandedImageItem,
  type ExpandedImagePreview,
  expandedImageKey,
} from "./ExpandedImagePreview";
import { resolveExternalWebLinkHost } from "./externalLinkContextMenu";
import { useAssetUrlRefresh, useAssetUrlState } from "../../assets/assetUrls";
import { OpenMediaLink } from "../media/OpenMediaLink";
import { MediaActions, type MediaActionSource, useMediaActions } from "../media/MediaActions";
import type { AttachPreviewFile } from "../media/mediaContent";
import { MediaVideoPlayer } from "../media/MediaVideoPlayer";
import { isContextMenuOpen } from "../../contextMenuFallback";
import {
  SnapShotAccessibilityData,
  SnapShotCopyButton,
  SnapShotContentsButton,
  snapShotAccessibilityDetails,
} from "./SnapShotAttachmentDetails";
import { ZoomableImage, type ZoomableImageHandle } from "./ZoomableImage";
import {
  type EditedImage,
  ImageAnnotationOverlay,
  type ImageAnnotationStatus,
} from "./ImageAnnotationOverlay";
import { composerFloatingLayerProps } from "./composerEventScope";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { registerThreadOverlay } from "./threadOverlayRetention";
import { mediaReferenceFileName } from "@t3tools/client-runtime/media-reference";
import { mediaMimeType, mediaMimeTypeFromExtension } from "@t3tools/shared/mediaPreview";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface ExpandedImageDialogProps {
  preview: ExpandedImagePreview;
  onClose: () => void;
  onAttachFile?: AttachPreviewFile | undefined;
}

function AttachPreviewFileButton(props: {
  readonly source: MediaActionSource;
  readonly disabled: boolean;
  readonly onAttach: AttachPreviewFile;
}) {
  const gt = useGT();
  const { readAttachmentFile, canReadMedia } = useMediaActions(props.source);
  const [attaching, setAttaching] = useState(false);
  const disabled = props.disabled || !canReadMedia || attaching;
  const label = gt`Add to chat`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          aria-label={label}
          aria-disabled={disabled}
          onClick={() => {
            if (disabled) return;
            setAttaching(true);
            void props.onAttach(readAttachmentFile).finally(() => setAttaching(false));
          }}
          size="icon-micro"
          variant="overlay"
        />
      }
      label={label}
      side="bottom"
    >
      <MessageSquarePlusIcon className="size-3" aria-hidden="true" />
    </SharedTooltipTrigger>
  );
}

// A saved drawing replaces the draft's bytes; show them without reopening the preview.
function withEditedImage(
  item: ExpandedImageItem | undefined,
  edited: EditedImage | undefined,
): ExpandedImageItem | undefined {
  if (!item || !edited) return item;
  return {
    ...item,
    src: edited.src,
    name: edited.file.name,
    mimeType: edited.file.type,
    ...(item.edit
      ? {
          edit: {
            ...item.edit,
            file: edited.file,
            name: edited.file.name,
            mimeType: edited.file.type,
          },
        }
      : {}),
  };
}

// Personal build: a full-window lightbox. A top bar names the media, the stage
// centers it between large arrows, and a film strip lists the rest of the
// gallery (the whole chat, when opened from the timeline).
// Viewport padding (48) + top bar (40) + film strip with its gap (~96).

function wrapExpandedImageIndex(index: number, imageCount: number): number {
  return imageCount > 0 ? ((index % imageCount) + imageCount) % imageCount : 0;
}
const FILM_STRIP_RESERVED_HEIGHT = 200;
const TOP_BAR_RESERVED_HEIGHT = 110;

const EXPANDED_MEDIA_STATE_CLASS_NAME =
  "flex aspect-auto h-48 min-h-0 w-[min(var(--media-width),32rem)] flex-col items-center justify-center gap-3 rounded-lg border border-white/10 bg-black p-6 text-center text-sm text-white shadow-2xl";

function ExpandedMediaFailure({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className={EXPANDED_MEDIA_STATE_CLASS_NAME}>
      {children}
    </div>
  );
}

function itemMimeType(item: ExpandedImageItem): string | undefined {
  if (item.mimeType) return item.mimeType;
  const reference = item.actionsSource?.reference;
  const fileName = reference && mediaReferenceFileName(reference);
  if (fileName) {
    return mediaMimeTypeFromExtension(fileName.slice(fileName.lastIndexOf("."))) ?? undefined;
  }
  return mediaMimeType(item.src ?? "") ?? undefined;
}

/**
 * The loadable URL for an item. Media listed from the chat carries an asset
 * instead of a URL; it is signed only once something shows it.
 */
function useExpandedImageSrc(item: ExpandedImageItem | null) {
  const asset = item !== null && item.src === null ? item.actionsSource?.asset : undefined;
  const assetUrl = useAssetUrlState(asset?.environmentId ?? null, asset?.resource ?? null);
  if (item === null) return { src: null, failed: false };
  if (!asset) return { src: item.src, failed: item.src === null };
  return {
    src: assetUrl._tag === "Success" ? assetUrl.url + (item.srcFragment ?? "") : null,
    failed: assetUrl._tag === "Failure",
  };
}

function ExpandedVideo({ item }: { readonly item: ExpandedImageItem }) {
  const asset = item.actionsSource?.asset;
  const assetUrl = useAssetUrlState(asset?.environmentId ?? null, asset?.resource ?? null);
  const refreshAssetUrl = useAssetUrlRefresh(asset?.environmentId ?? null, asset?.resource ?? null);
  const src = asset
    ? assetUrl._tag === "Success"
      ? assetUrl.url + (item.srcFragment ?? "")
      : null
    : item.src;
  return (
    <MediaVideoPlayer
      src={src}
      label={item.name}
      sourceFailed={assetUrl._tag === "Failure"}
      originalUrl={item.originalUrl}
      preload="metadata"
      autoPlay={item.autoPlay ?? true}
      className="block max-h-[var(--media-height)] max-w-[var(--media-width)] text-center"
      videoClassName="aspect-auto max-h-[var(--media-height)] w-auto max-w-[var(--media-width)] rounded-lg shadow-2xl"
      stateClassName={EXPANDED_MEDIA_STATE_CLASS_NAME}
      onRetry={asset ? refreshAssetUrl : undefined}
    />
  );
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

export const ExpandedImageDialog = memo(function ExpandedImageDialog({
  preview,
  onClose,
  onAttachFile,
}: ExpandedImageDialogProps) {
  const gt = useGT();
  const imageCount = preview.images.length;
  const [index, setIndex] = useState(() => wrapExpandedImageIndex(preview.index, imageCount));
  const [failedImageSrc, setFailedImageSrc] = useState<string | null>(null);
  const [accessibilityDetailsSrc, setAccessibilityDetailsSrc] = useState<string | null>(null);
  const zoomableImageRef = useRef<ZoomableImageHandle>(null);
  const filmStripRef = useRef<HTMLDivElement>(null);
  // Drawing happens in place over the current image, so the lightbox around it never moves.
  const [editing, setEditing] = useState(false);
  const [editStatus, setEditStatus] = useState<ImageAnnotationStatus>({
    dirty: false,
    saving: false,
  });
  const [editedImages, setEditedImages] = useState<Readonly<Record<number, EditedImage>>>({});
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const [returnFocus] = useState(() => {
    const target = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return { target, focusVisible: target?.matches(":focus-visible") ?? false };
  });
  // The host unmounts the dialog outright, so Base UI never runs finalFocus. Without
  // this, focus stays on the removed dialog, and the composer that owned the opener
  // reads that as a blur and rests. Preserve mouse focus when Escape closes it.
  const close = () => {
    flushSync(onClose);
    const { target, focusVisible } = returnFocus;
    if (target?.isConnected) target.focus({ preventScroll: true, focusVisible });
  };
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  // Only a press that starts and ends on the same empty area closes; a drag across it does not.
  const backdropPressRef = useRef<EventTarget | null>(null);
  const item = withEditedImage(preview.images[index], editedImages[index]) ?? null;
  const hasGallery = imageCount > 1;
  const image = useExpandedImageSrc(item?.type === "video" ? null : item);
  const source: MediaActionSource = item?.actionsSource ?? {
    kind: item?.type === "video" ? "video" : "image",
    name: item?.name ?? gt`Media`,
    src: item?.src ?? null,
  };
  const openFile = source.onOpenFile;
  const actionsSource: MediaActionSource = {
    ...source,
    ...(source.src === null && image.src !== null ? { src: image.src } : {}),
    ...(openFile
      ? {
          onOpenFile: () => {
            openFile();
            close();
          },
        }
      : {}),
  };

  const exitEdit = () => {
    // Commit saving: false before focusing so the draw button is enabled in the DOM.
    flushSync(() => {
      setEditing(false);
      setEditStatus({ dirty: false, saving: false });
    });
    editButtonRef.current?.focus({ preventScroll: true });
  };
  const cancelEdit = () => {
    if (!editStatus.saving) exitEdit();
  };
  const navigationLocked = editing && editStatus.dirty;
  const selectIndex = (next: number) => {
    if (editing) {
      if (editStatus.dirty) return;
      exitEdit();
    }
    setIndex(wrapExpandedImageIndex(next, imageCount));
  };
  const navigateImage = (direction: -1 | 1) => selectIndex(index + direction);

  // Keeps the current thumbnail centered in the strip; the first placement is instant.
  const placedFilmStrip = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the film strip DOM node to center the current thumbnail
  useEffect(() => {
    const strip = filmStripRef.current;
    const thumb = strip?.querySelector<HTMLElement>(`[data-index="${index}"]`);
    if (!strip || !thumb) return;
    strip.scrollTo({
      left: thumb.offsetLeft - (strip.clientWidth - thumb.offsetWidth) / 2,
      behavior: placedFilmStrip.current ? "smooth" : "instant",
    });
    placedFilmStrip.current = true;
  }, [index]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || isContextMenuOpen() || event.target instanceof HTMLVideoElement)
      return;
    if (!editing && zoomableImageRef.current?.pan(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!hasGallery) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      navigateImage(-1);
      return;
    }
    if (event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    navigateImage(1);
  };

  if (!item) return null;
  const isVideo = item.type === "video";
  const editTarget = editing && !isVideo ? item.edit : undefined;
  const openOriginalLink =
    item.originalUrl && resolveExternalWebLinkHost(item.originalUrl) !== null ? (
      <OpenMediaLink originalUrl={item.originalUrl} />
    ) : null;
  const accessibilityDetails = item.source ? snapShotAccessibilityDetails(item.source) : undefined;
  const showingAccessibilityDetails =
    Boolean(accessibilityDetails) && accessibilityDetailsSrc === item.src;
  const contentsLabel = showingAccessibilityDetails
    ? gt`Show screenshot`
    : accessibilityDetails?.format === "json"
      ? gt`Show accessibility JSON`
      : gt`Show extracted text`;
  const closeOnBackdrop = (event: MouseEvent<HTMLElement>) => {
    if (editing || event.target !== event.currentTarget) return;
    if (backdropPressRef.current === event.target) close();
  };

  return (
    <Dialog
      open
      onOpenChange={(open, eventDetails) => {
        if (open) return;
        // Escape belongs to an open context menu first.
        if (eventDetails.reason === "escape-key" && isContextMenuOpen()) {
          eventDetails.cancel();
          return;
        }
        // While drawing, Escape cancels the drawing and nothing else closes the preview.
        if (editing) {
          eventDetails.cancel();
          if (eventDetails.reason === "escape-key") cancelEdit();
          return;
        }
        close();
      }}
    >
      <DialogPopup
        {...composerFloatingLayerProps}
        variant="media"
        mediaControlsPlacement="inside"
        showCloseButton={false}
        bottomStickOnMobile={false}
        className={cn(
          "row-start-1 h-full max-h-full w-full max-w-full items-stretch overflow-hidden [--media-width:92vw] sm:[--media-width:calc(92vw-96px)]",
          hasGallery
            ? "[--media-height:min(calc((100vh-var(--native-titlebar-height,0px))*0.86),calc(100vh-var(--native-titlebar-height,0px)-200px))]"
            : "[--media-height:min(calc((100vh-var(--native-titlebar-height,0px))*0.86),calc(100vh-var(--native-titlebar-height,0px)-110px))]",
        )}
        onKeyDown={onKeyDown}
        initialFocus={closeButtonRef}
        finalFocus={() => returnFocus.target}
        onPointerDown={(event) => {
          backdropPressRef.current = event.target;
        }}
        // A press released elsewhere still clicks their common ancestor, which may be a backdrop.
        onPointerUp={(event) => {
          if (event.target !== backdropPressRef.current) backdropPressRef.current = null;
        }}
        onClick={closeOnBackdrop}
      >
        <DialogTitle className="sr-only">
          {isVideo ? gt`Expanded video preview` : gt`Expanded image preview`}
        </DialogTitle>
        <div className="flex h-10 shrink-0 items-center gap-3 text-white" onClick={closeOnBackdrop}>
          {hasGallery ? (
            <span className="shrink-0 text-xs tabular-nums text-white/55">
              {index + 1} / {imageCount}
            </span>
          ) : null}
          <span
            className="min-w-0 truncate text-sm text-white/90"
            aria-live="polite"
            aria-atomic="true"
          >
            {item.name}
          </span>
          <div className="ms-auto flex shrink-0 items-center gap-2">
            {accessibilityDetails && item.source ? (
              <SharedTooltipTrigger
                render={
                  <Button
                    aria-label={contentsLabel}
                    aria-pressed={showingAccessibilityDetails}
                    disabled={editing}
                    onClick={() =>
                      setAccessibilityDetailsSrc(showingAccessibilityDetails ? null : item.src)
                    }
                    size="icon-micro"
                    variant="overlay"
                  />
                }
                label={contentsLabel}
                side="bottom"
              >
                {showingAccessibilityDetails ? (
                  <ImageIcon className="size-3" aria-hidden="true" />
                ) : (
                  <TextIcon className="size-3" aria-hidden="true" />
                )}
              </SharedTooltipTrigger>
            ) : item.source ? (
              <SnapShotContentsButton source={item.source} side="bottom" />
            ) : null}
            {item.edit && !isVideo ? (
              <SharedTooltipTrigger
                render={
                  <Button
                    ref={editButtonRef}
                    aria-label={gt`Draw on image`}
                    aria-pressed={editing}
                    disabled={showingAccessibilityDetails || editStatus.saving}
                    onClick={() => (editing ? cancelEdit() : setEditing(true))}
                    size="icon-micro"
                    variant={editing ? "default" : "overlay"}
                  />
                }
                label={gt`Draw on image`}
                side="bottom"
              >
                <PencilIcon className="size-3" aria-hidden="true" />
              </SharedTooltipTrigger>
            ) : null}
            {onAttachFile ? (
              <AttachPreviewFileButton
                source={actionsSource}
                disabled={
                  (actionsSource.src === null && actionsSource.asset === undefined) ||
                  (!isVideo &&
                    (image.failed || (image.src !== null && failedImageSrc === image.src))) ||
                  editing
                }
                onAttach={onAttachFile}
              />
            ) : null}
            {item.onCopySnapshot ? <SnapShotCopyButton onCopy={item.onCopySnapshot} /> : null}
            <Button
              type="button"
              ref={closeButtonRef}
              size="icon-sm"
              variant="media-close"
              onClick={editing ? cancelEdit : close}
              aria-label={
                editing
                  ? gt`Cancel drawing`
                  : isVideo
                    ? gt`Close video preview`
                    : gt`Close image preview`
              }
            >
              <XIcon />
            </Button>
          </div>
        </div>
        <div
          className="relative my-3 flex min-h-0 flex-1 items-center justify-center"
          onClick={closeOnBackdrop}
        >
          {hasGallery && (
            <Button
              type="button"
              size="icon-lg"
              variant="media-navigation"
              className="left-0"
              aria-label={gt`Previous media`}
              disabled={navigationLocked}
              onClick={() => navigateImage(-1)}
            >
              <ChevronLeftIcon className="size-7" />
            </Button>
          )}
          <MediaActions source={actionsSource} showTooltip={false}>
            <div className="relative isolate z-10 max-w-[var(--media-width)]">
              {item.type === "video" ? (
                <ExpandedVideo key={index} item={item} />
              ) : showingAccessibilityDetails ? (
                accessibilityDetails ? (
                  <SnapShotAccessibilityData
                    details={accessibilityDetails}
                    className="h-[min(var(--media-height),40rem)] w-[min(var(--media-width),42rem)] transition-opacity duration-140 ease-out starting:opacity-0 rounded-lg border border-border/70 bg-background p-4 text-xs leading-5 shadow-2xl motion-reduce:transition-none"
                  />
                ) : null
              ) : image.failed || (image.src !== null && failedImageSrc === image.src) ? (
                <ExpandedMediaFailure>
                  <p>
                    {openOriginalLink
                      ? gt`This image could not be loaded.`
                      : gt`Image unavailable. The file may have been moved or deleted.`}
                  </p>
                  {openOriginalLink}
                </ExpandedMediaFailure>
              ) : image.src === null ? (
                <div role="status" className={EXPANDED_MEDIA_STATE_CLASS_NAME}>
                  {gt`Loading image…`}
                </div>
              ) : (
                <ZoomableImage
                  ref={zoomableImageRef}
                  key={`${index}:${image.src}`}
                  src={image.src}
                  name={item.name}
                  mimeType={itemMimeType(item)}
                  reservedHeight={hasGallery ? FILM_STRIP_RESERVED_HEIGHT : TOP_BAR_RESERVED_HEIGHT}
                  onError={() => setFailedImageSrc(image.src)}
                  overlay={
                    editTarget ? (
                      <ImageAnnotationOverlay
                        target={editTarget}
                        onStatusChange={setEditStatus}
                        onSaved={(edited) => {
                          setEditedImages((current) => ({ ...current, [index]: edited }));
                          exitEdit();
                        }}
                        onExit={exitEdit}
                      />
                    ) : undefined
                  }
                />
              )}
            </div>
          </MediaActions>
          {hasGallery && (
            <Button
              type="button"
              size="icon-lg"
              variant="media-navigation"
              className="right-0"
              aria-label={gt`Next media`}
              disabled={navigationLocked}
              onClick={() => navigateImage(1)}
            >
              <ChevronRightIcon className="size-7" />
            </Button>
          )}
        </div>
        {hasGallery && (
          <div
            ref={filmStripRef}
            role="group"
            aria-label={gt`Media in this chat`}
            className="relative mx-auto flex max-w-full shrink-0 gap-2 overflow-x-auto overscroll-contain p-1.5 [scrollbar-width:none]"
          >
            {preview.images.map((thumb, thumbIndex) => (
              <FilmStripThumb
                // oxlint-disable-next-line react/no-array-index-key -- the gallery is fixed while open
                key={thumbIndex}
                item={withEditedImage(thumb, editedImages[thumbIndex]) ?? thumb}
                index={thumbIndex}
                active={thumbIndex === index}
                disabled={navigationLocked && thumbIndex !== index}
                onSelect={selectIndex}
              />
            ))}
          </div>
        )}
      </DialogPopup>
    </Dialog>
  );
});

// Keep preview state outside ChatView to isolate dialog renders.
type ExpandedImagePreviewState = {
  readonly threadKey: string;
  readonly preview: ExpandedImagePreview;
  readonly fromTimeline: boolean;
} | null;

const expandedImagePreviewAtom = Atom.make<ExpandedImagePreviewState>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("chat:expanded-image-preview"),
);

function ownedSrc(state: ExpandedImagePreviewState): string | null {
  const item = state?.preview.images[state.preview.index];
  return item?.ownsSrc === true ? item.src : null;
}

// The preview owns a blob URL made for it, so whatever replaces it releases that URL.
function setExpandedImagePreview(next: ExpandedImagePreviewState): void {
  const previous = ownedSrc(appAtomRegistry.get(expandedImagePreviewAtom));
  appAtomRegistry.set(expandedImagePreviewAtom, next);
  if (previous !== null && previous !== ownedSrc(next)) URL.revokeObjectURL(previous);
}

export function openExpandedImagePreview(
  threadKey: string,
  preview: ExpandedImagePreview,
  fromTimeline = false,
): void {
  setExpandedImagePreview({ threadKey, preview, fromTimeline });
}

function closeExpandedImagePreview(): void {
  setExpandedImagePreview(null);
}

// Leaving the thread's route (or the chat view) drops its preview.
registerThreadOverlay((threadKey) => {
  const current = appAtomRegistry.get(expandedImagePreviewAtom);
  if (current !== null && current.threadKey !== threadKey) closeExpandedImagePreview();
});

export function ExpandedImageDialogHost({
  threadKey,
  onAttachFile,
}: {
  readonly threadKey: string;
  readonly onAttachFile?: AttachPreviewFile | undefined;
}) {
  const state = useAtomValue(expandedImagePreviewAtom);
  if (state?.threadKey !== threadKey) return null;
  const { preview, fromTimeline } = state;
  return (
    <ExpandedImageDialog
      key={expandedImageKey(preview)}
      preview={preview}
      onClose={closeExpandedImagePreview}
      onAttachFile={fromTimeline ? onAttachFile : undefined}
    />
  );
}
