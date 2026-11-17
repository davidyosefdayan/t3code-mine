// Personal build: how upstream's pull request panel differs when it fills a page (the list sits in
// the sidebar) instead of the right panel.
import { useInPage } from "../page/Page";

/** Over a translucent theme a sticky section title would float over the text under it. */
export function usePageStaticHeading(): string | false {
  return useInPage() && "static bg-transparent";
}

/**
 * The page's top line already names the pull request, so the panel's crumbs (its header grid's
 * first cell) stay hidden until the title scrolls away and they show it instead.
 */
export function usePageHiddenCrumbs(condensed = false): string | false {
  return useInPage() && !condensed && "[&>:first-child]:invisible";
}
