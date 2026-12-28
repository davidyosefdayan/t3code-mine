# Page anatomy (personal build)

Every full page is app rail, page sidebar, then the page, and reads the same wherever you land.
Pages use [`Page`](../../apps/web/src/components/page/Page.tsx); each page's sidebar is listed
in `PAGE_SIDEBARS` in [`AppSidebarLayout`](../../apps/web/src/components/AppSidebarLayout.tsx).

- **Sidebar picks what you see**: a title row, the search bar, then the list. Anything that
  switches what the page shows lives here, never in the header. List pages draw their list into
  the sidebar through `PageSidebarSlot`, so the list's state stays in the page.
- **Header**: one row, as tall as the sidebar's title row. The left is where the open item lives
  (a repo and its number, a skill's agent), never the page's own name, then the item's tabs
  (`PageHeaderTabs`). The right holds icon actions and at most one main button. A shared detail
  view that also lives in a side panel checks `useInPage()`. Pull requests keep upstream's detail
  header (title that condenses, tab bar, actions), so that file merges cleanly.
- **Body has two widths**: reading width (the chat column's) for things you read, wide for data.
  `PageBody` is the scroller for a page's own content; a view with its own scroller uses
  `PAGE_SCROLLER`.
- **Nothing open until you pick**: a page opens on `PageEmpty` (its rail icon, a title and one
  line) and shows an item only once you choose one in the sidebar.
- **Tabs only for sections of one item**, such as a pull request's summary and files. List pages
  have no tabs: the sidebar list does that job. A segmented `ToggleGroup` switches between views
  of one thing, at the top of the content or as a section's action.
- **Sidebar groups** use the thread list's group title (`SidebarListGroup`), which folds its group.
- **Sections**: [`PageSection`](../../apps/web/src/components/page/PageSection.tsx) titles a
  block with an optional description and one action. Its content is one or more `PageCard`s, the
  same surface as `SettingsGroup`. Numbers use `PageStat`; a page leads with at most one `hero`.
- **Empty and loading**: `PageMessage` says there is nothing to show. A placeholder takes the
  real content's footprint, and a refresh keeps the previous numbers on screen (dimmed). Never
  draw a stand-in value that the real data then redraws.
