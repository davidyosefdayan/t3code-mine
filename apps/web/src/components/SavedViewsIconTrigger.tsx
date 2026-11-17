// Personal build: the saved views menu as an icon in a sidebar list's search bar.
import { BookmarkIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { SidebarMenuButton } from "./ui/sidebar";

/** Draws its own icon in place of the menu's labelled button content. */
export function SavedViewsIconTrigger({
  active,
  ...props
}: ComponentProps<typeof SidebarMenuButton> & { active: boolean }) {
  return (
    <SidebarMenuButton
      {...props}
      size="icon"
      type="button"
      isActive={active}
      className="relative size-7 shrink-0"
    >
      <BookmarkIcon aria-hidden className="size-4" />
    </SidebarMenuButton>
  );
}
