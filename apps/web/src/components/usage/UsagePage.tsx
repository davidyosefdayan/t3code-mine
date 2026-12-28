import { ChatGptUsageButton } from "../settings/ChatGptUsageButton";
import { usesChatGptSharing } from "@t3tools/shared/usageLimits";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { useAtomValue } from "@effect/atom-react";
import type { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import * as Atom from "effect/reactivity/Atom";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  USAGE_CONTRACT_VERSION,
  type UsageProviderKind,
  type UsageSummaryInput,
} from "@t3tools/contracts/usage";
import {
  CircleAlertIcon,
  ChevronDownIcon,
  EllipsisIcon,
  InfoIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { Fragment, type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { T, useGT, useLocale, useMessages, Var, plural, part } from "gt-react";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Cause from "effect/Cause";
import { environmentIdsKey, refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import {
  updatingProvidersLabel,
  usageEnvironmentProgress,
  usageLoadingState,
} from "@t3tools/client-runtime/state/usage-progress";

import {
  isCompatibleUsageContractVersion,
  isModelCostUnknown,
  type DailyTotals,
  type HourlyTotals,
  type MergedUsage,
} from "@t3tools/shared/usageMerge";

import { cn } from "../../lib/utils";
import {
  handleHighlightedPinKeyDown,
  isPinnedSectionBoundary,
  useSetEnvironmentPinned,
} from "../../hooks/useEnvironmentPin";
import { useOrderWhileOpen } from "../../hooks/useOrderWhileOpen";
import { usePrimarySettings } from "../../hooks/useSettings";
import { resolveHour12 } from "../../timestampFormat";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentPresentations } from "../../state/presentation";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { isModelPickerOpen } from "../../modelPickerVisibility";
import { shortcutLabelForCommand } from "../../keybindings";
import type { EnvironmentUsageStatus } from "@t3tools/client-runtime/state/usage-selection";
import { refreshUsageBreakdowns, useUsage } from "../../state/usage";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  enumerateDays,
  enumerateHourStarts,
  formatCount,
  formatDateTimeShort,
  formatDayShort,
  formatHourShort,
  formatPercent,
  formatTokens,
  formatUsd,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import {
  formatUsageContractMismatch,
  formatCacheSavings,
  usageSourceMessages,
} from "@t3tools/shared/usageFormatCopy";
import { Button, InlineButton } from "../ui/button";
import { ProjectPinButton } from "../ProjectPinButton";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { Skeleton } from "../ui/skeleton";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { isElectron } from "../../env";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { PageCard, PageMessage, PageSection, PageStat } from "../page/PageSection";
import { UsageLimitsOverview, UsageProviderLimits } from "./UsageLimitsDashboard";
import type { UsageAccessPrompt } from "@t3tools/client-runtime/state/usage-access";
import { UsageAccessQuestion } from "./UsageAccessDialog";
import { UsagePriceOverrides } from "./UsagePriceOverrides";
import { UsageProviderChart } from "./UsageProviderChart";
import { SpeedPremium, UsageModelDialog } from "./UsageModelDialog";
import { UsageShareBar } from "./UsageShareBar";
import {
  costTypeSegments,
  modelShare,
  sortModelsByTokens,
  speedCostSegments,
  tokenTypeSegments,
} from "./usageBreakdown";
import {
  METRIC_OPTIONS,
  WINDOW_OPTIONS,
  resolveUsageShortcut,
  type UsageMetric,
} from "./usageShortcuts";
import {
  PROVIDER_ORDER,
  PROVIDER_PRESENTATION,
  providersWithUsage,
  rankProvidersByMetric,
} from "./usageProviders";
import {
  readUsagePagePreferences,
  saveUsagePagePreferences,
  type UsagePagePreferences,
} from "./usagePagePreferences";

/** Personal build: Spend's units. Limits and Spend are switched from the Usage sidebar. */
const SPEND_OPTIONS = METRIC_OPTIONS.filter((option) => option.value !== "limits");

function isUsageWindowDays(value: number): value is UsagePagePreferences["windowDays"] {
  return WINDOW_OPTIONS.some((option) => option.days === value);
}

const providerLabel = (provider: UsageProviderKind) => PROVIDER_PRESENTATION[provider].label;

function usageLoading(
  showingKept: boolean,
  selectedEnvironments: Parameters<typeof usageLoadingState>[0],
  refreshingUsage: boolean,
  hiddenProviders: ReadonlySet<UsageProviderKind>,
) {
  if (showingKept) {
    return { partial: true, everyProvider: true, providers: new Set<UsageProviderKind>() };
  }
  const state = usageLoadingState(selectedEnvironments, refreshingUsage);
  const providers = new Set([...state.providers].filter((p) => !hiddenProviders.has(p)));
  return {
    partial: state.everyProvider || providers.size > 0,
    everyProvider: state.everyProvider,
    providers,
  };
}

/** Keep dialog selection outside UsagePage so opening/closing rerenders only its host. */
const selectedUsageModelKeyAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("usage:selected-model-key"),
);

function selectUsageModel(key: string | null): void {
  appAtomRegistry.set(selectedUsageModelKeyAtom, key);
}

function UsageModelDialogHost({
  models,
  onSetPrice,
  ...dialogProps
}: Omit<Parameters<typeof UsageModelDialog>[0], "model" | "onSetPrice" | "onClose"> & {
  readonly models: MergedUsage["models"];
  readonly onSetPrice: (model: string) => void;
}) {
  const selectedKey = useAtomValue(selectedUsageModelKeyAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the shared selected-model atom on unmount
  useEffect(() => () => selectUsageModel(null), []);
  const model =
    selectedKey === null
      ? undefined
      : models.find((candidate) => `${candidate.provider}:${candidate.model}` === selectedKey);
  if (model === undefined) return null;
  return (
    <UsageModelDialog
      {...dialogProps}
      model={model}
      onSetPrice={() => {
        selectUsageModel(null);
        onSetPrice(model.model);
      }}
      onClose={() => selectUsageModel(null)}
    />
  );
}

export interface UsagePageProps {
  /** Personal build: the provider page from the URL (a driver kind), or `all` for the overview. */
  readonly view?: string;
  /** The unit charts show, from the URL. */
  readonly unit?: "cost" | "tokens";
  readonly onNavigate?: (next: {
    readonly view: string;
    readonly unit?: "cost" | "tokens";
  }) => void;
}

/** Usage kinds hidden on a provider's page: every kind but its own. */
function hiddenForView(view: string): ReadonlySet<UsageProviderKind> {
  if (view === "all") return new Set();
  return new Set(PROVIDER_ORDER.filter((kind) => PROVIDER_PRESENTATION[kind].driverKind !== view));
}

export function UsagePage({
  view: controlledView,
  unit: controlledUnit,
  onNavigate,
}: UsagePageProps = {}) {
  const [preferences, setPreferences] = useState(readUsagePagePreferences);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const hour12 = usePrimarySettings((settings) => resolveHour12(settings.timestampFormat));
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const shortcutTitle = (
    option: (typeof METRIC_OPTIONS)[number] | (typeof WINDOW_OPTIONS)[number],
  ) => {
    const shortcut = shortcutLabelForCommand(keybindings, option.command, {
      context: { usagePageOpen: true },
    });
    return shortcut ? gt`${{ label: m(option.label) }} (${{ shortcut }})` : m(option.label);
  };
  const [windowSelection, setWindowSelection] = useState(() => ({
    days: preferences.windowDays,
    window: makeWindow(
      preferences.windowDays,
      undefined,
      preferences.windowDays === 1 ? "hour" : "day",
    ),
  }));
  const view = controlledView ?? preferences.provider ?? "all";
  const metric = controlledUnit ?? preferences.spendMetric ?? "cost";
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [limitsNow, setLimitsNow] = useState(() => Date.now());
  const refreshingRef = useRef(false);
  const modalActionsRef = useRef<DialogPrimitive.Root.Actions | null>(null);
  const [priceDialog, setPriceDialog] = useState<{ readonly model?: string } | null>(null);
  const [selectedEnvironmentIds, setSelectedEnvironmentIds] =
    useState<ReadonlySet<EnvironmentId> | null>(null);
  const hiddenProviders = hiddenForView(view);
  const { days: windowDays, window } = windowSelection;
  const isPast24Hours = windowDays === 1;
  const {
    merged: answeredUsage,
    environments,
    selectedEnvironments,
    shown,
    isPartial,
    refresh,
  } = useUsage(window, selectedEnvironmentIds, hiddenProviders);
  const merged = shown?.merged ?? answeredUsage;
  const shownWindow = shown?.window ?? window;
  const shownHourly = shownWindow.resolution === "hour";
  const refreshingUsage = isRefreshing;
  const showingKept = shown !== null && shown.window !== window;
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const presentationsWithProviders = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
  );
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });

  const accessPrompts: UsageAccessPrompt[] = selectedEnvironments.flatMap((environment) =>
    environment.accessRequests.map((request) => ({
      environmentId: environment.environmentId,
      environmentLabel: environment.label,
      instanceId: request.instanceId,
      driver: request.driver,
    })),
  );

  const canReadDiagnostics = selectedEnvironments.some(
    (environment) => environment.canReadDiagnostics,
  );

  const updatePreferences = (patch: Partial<UsagePagePreferences>) => {
    const nextPreferences = { ...preferences, ...patch };
    setPreferences(nextPreferences);
    saveUsagePagePreferences(nextPreferences);
  };
  const selectWindow = (days: number) => {
    if (!isUsageWindowDays(days)) return;
    updatePreferences({ windowDays: days });
    setWindowSelection({
      days,
      window: makeWindow(days, undefined, days === 1 ? "hour" : "day"),
    });
  };
  // Personal build: the sidebar picks the provider page; the unit is the charts' toggle.
  const selectView = (nextView: string) => {
    updatePreferences({ provider: nextView });
    onNavigate?.({ view: nextView, unit: metric });
  };
  const selectMetric = (nextMetric: UsageMetric) => {
    if (nextMetric === "limits") {
      selectView("all");
      return;
    }
    updatePreferences({ spendMetric: nextMetric });
    onNavigate?.({ view, unit: nextMetric });
  };
  const refreshLimits = (automatic = false) =>
    // Settled so the timestamp still advances when a refresh throws.
    settlePromise(() =>
      Promise.all(
        Array.from(presentations, ([environmentId, presentation]) => {
          if (selectedEnvironmentIds !== null && !selectedEnvironmentIds.has(environmentId)) return;
          if (presentation.connection.phase === "connected" && presentation.serverConfig !== null) {
            return refreshUsageLimits(
              environmentId,
              () =>
                refreshProviders({
                  environmentId,
                  input: { limitsOnly: true, fresh: !automatic },
                }),
              automatic,
            );
          }
        }),
      ),
    ).then((result) => {
      setLimitsNow(Date.now());
      if (!AsyncResult.isSuccess(result)) throw Cause.squash(result.cause);
    });
  const onUsageKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      isCommandPaletteOpen() ||
      isModelPickerOpen()
    )
      return;

    const command = resolveUsageShortcut(event, keybindings);
    if (command === "usage.open") {
      event.preventDefault();
      event.stopPropagation();
      modalActionsRef.current?.close();
      return;
    }
    const metricOption = METRIC_OPTIONS.find((option) => option.command === command);
    const periodOption = WINDOW_OPTIONS.find((option) => option.command === command);
    if (!metricOption && !periodOption) return;

    event.preventDefault();
    event.stopPropagation();
    if (metricOption) selectMetric(metricOption.value);
    if (periodOption) selectWindow(periodOption.days);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window capture keydown listener for usage metric, period, and close shortcuts
  useEffect(() => {
    globalThis.window.addEventListener("keydown", onUsageKeyDown, true);
    return () => globalThis.window.removeEventListener("keydown", onUsageKeyDown, true);
  }, []);

  const refreshWindow = () => {
    if (refreshingRef.current) return;
    const nextWindow = makeWindow(windowDays, undefined, isPast24Hours ? "hour" : "day");
    if (
      nextWindow.sinceDay !== window.sinceDay ||
      nextWindow.untilDay !== window.untilDay ||
      nextWindow.sinceTime !== window.sinceTime ||
      nextWindow.untilTime !== window.untilTime
    ) {
      setWindowSelection({ days: windowDays, window: nextWindow });
    }
    refreshUsageBreakdowns();
    refreshingRef.current = true;
    setIsRefreshing(true);
    void Promise.allSettled([refreshLimits(), refresh(nextWindow)]).finally(() => {
      refreshingRef.current = false;
      setIsRefreshing(false);
    });
  };
  const connectedLimitsEnvironments = environmentIdsKey(
    [...presentations]
      .filter(
        ([environmentId, presentation]) =>
          presentation.connection.phase === "connected" &&
          presentation.serverConfig !== null &&
          (selectedEnvironmentIds === null || selectedEnvironmentIds.has(environmentId)),
      )
      .map(([environmentId]) => environmentId),
  );
  const autoRefreshLimits = useEffectEvent(() => {
    void refreshLimits(true);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes provider limits from the server when the connected environment set changes
  useEffect(() => {
    if (connectedLimitsEnvironments) autoRefreshLimits();
  }, [connectedLimitsEnvironments]);

  const days = enumerateDays(shownWindow.sinceDay, shownWindow.untilDay);
  const hours =
    shownWindow.sinceTime === undefined || shownWindow.untilTime === undefined
      ? []
      : enumerateHourStarts(shownWindow.sinceTime, shownWindow.untilTime);
  const showChatGptSharing =
    !hiddenProviders.has("codex") &&
    [...presentationsWithProviders].some(
      ([id, presentation]) =>
        (selectedEnvironmentIds === null || selectedEnvironmentIds.has(id)) &&
        (presentation.serverConfig?.providers ?? []).some(usesChatGptSharing),
    );

  const windowLabel =
    shownHourly && shownWindow.sinceTime !== undefined && shownWindow.untilTime !== undefined
      ? gt`${{ start: formatDateTimeShort(shownWindow.sinceTime, shownWindow.timeZone, hour12, locale) }} to ${{ end: formatDateTimeShort(shownWindow.untilTime, shownWindow.timeZone, hour12, locale) }}`
      : gt`${{ start: formatDayShort(shownWindow.sinceDay, locale) }} to ${{ end: formatDayShort(shownWindow.untilDay, locale) }}`;
  const topbarContent = (
    <div className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-2 @4xl/usage-header:flex">
      <WorkspaceBreadcrumb ariaLabel={gt`Usage breadcrumb`} className="min-w-0">
        <WorkspaceBreadcrumbItem>
          <h1>
            <T>Usage</T>
          </h1>
        </WorkspaceBreadcrumbItem>
        {/* Personal build: the computer picker only matters with more than one. */}
        {environments.length > 1 ? (
          <>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem className="min-w-10 shrink">
              <UsageEnvironmentFilter
                environments={environments}
                selectedEnvironments={selectedEnvironments}
                selectedEnvironmentIds={selectedEnvironmentIds}
                onSelectionChange={setSelectedEnvironmentIds}
                showUsageStatus
                refreshing={refreshingUsage}
                isPartial={isPartial}
                duplicateSources={merged.duplicateSources}
                contractMismatches={merged.contractMismatches}
              />
            </WorkspaceBreadcrumbItem>
          </>
        ) : null}
        <WorkspaceBreadcrumbSeparator />
        <WorkspaceBreadcrumbItem current className="min-w-10">
          <WorkspaceBreadcrumbText>{viewLabel(view)}</WorkspaceBreadcrumbText>
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      <div className="ms-auto flex shrink-0 items-center justify-end gap-1">
        <Button
          onClick={refreshWindow}
          aria-label="Refresh usage"
          aria-busy={isRefreshing}
          disabled={isRefreshing}
          size="icon-sm"
          variant="ghost"
        >
          <RefreshIcon size="sm" refreshing={isRefreshing} />
        </Button>
        <Menu>
          <MenuTrigger
            render={<Button size="icon-sm" variant="ghost" aria-label="More usage options" />}
          >
            <EllipsisIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => setPriceDialog({})}>
              <SlidersHorizontalIcon aria-hidden />
              Model prices
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
    </div>
  );

  return (
    <AppRouteModal label={gt`Usage`} actionsRef={modalActionsRef}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <WorkspacePageHeader electron={isElectron} className="@container/usage-header gap-1">
          {topbarContent}
          <AppRouteModalClose />
        </WorkspacePageHeader>

        <ScrollArea className="min-h-0 flex-1" scrollFade observeContent>
          <WorkspacePageContainer width="wide">
            {accessPrompts.length > 0 ? (
              <UsageAccessQuestion prompts={accessPrompts} />
            ) : selectedEnvironments.length === 0 ? (
              <PageMessage>
                {environments.length === 0
                  ? "Connect a computer to see usage."
                  : "Select a computer to see usage."}
              </PageMessage>
            ) : (
              <div className="flex flex-col gap-8">
                {view === "all" ? (
                  <UsageLimitsOverview
                    selectedEnvironmentIds={selectedEnvironmentIds}
                    now={limitsNow}
                    onSelectProvider={selectView}
                  />
                ) : (
                  <UsageProviderLimits
                    key={view}
                    provider={view}
                    selectedEnvironmentIds={selectedEnvironmentIds}
                    now={limitsNow}
                  />
                )}
                {shown === null ? (
                  <UsageSkeleton />
                ) : !canReadDiagnostics ? (
                  <PageMessage>
                    {selectedEnvironments.map((environment) => (
                      <span key={environment.environmentId} className="block">
                        {selectedEnvironments.length > 1 ? `${environment.label}: ` : null}
                        {environment.error}
                      </span>
                    ))}
                  </PageMessage>
                ) : (
                  <UsageOverview
                    merged={merged}
                    shownWindow={shownWindow}
                    hour12={hour12}
                    days={days}
                    hours={hours}
                    showingKept={showingKept}
                    metric={metric}
                    windowLabel={windowLabel}
                    showBreakdown={view === "all"}
                    selectedEnvironments={selectedEnvironments}
                    hiddenProviders={hiddenProviders}
                    refreshingUsage={refreshingUsage}
                    showChatGptSharing={showChatGptSharing}
                    onSelectModel={selectUsageModel}
                    spendUnitToggle={
                      // Personal build: the period only changes this chart, so it sits here.
                      <div className="flex items-center gap-1">
                        <Select
                          value={String(windowDays)}
                          onValueChange={(value) => selectWindow(Number(value))}
                        >
                          <SelectTrigger
                            aria-label="Usage period"
                            size="compact"
                            variant="ghost"
                            className="w-auto min-w-0"
                          >
                            <SelectValue>
                              {WINDOW_OPTIONS.find((option) => option.days === windowDays)?.label}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectPopup align="end" alignItemWithTrigger={false}>
                            {WINDOW_OPTIONS.map((option) => (
                              <SelectItem
                                key={option.days}
                                value={String(option.days)}
                                title={shortcutTitle(option)}
                              >
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                        <ToggleGroup
                          aria-label="Unit"
                          variant="segmented"
                          value={[metric]}
                          onValueChange={(next) => {
                            const value = next[0];
                            if (value === "cost" || value === "tokens") selectMetric(value);
                          }}
                        >
                          {SPEND_OPTIONS.map((option) => (
                            <Toggle
                              key={option.value}
                              value={option.value}
                              title={shortcutTitle(option)}
                            >
                              {option.label}
                            </Toggle>
                          ))}
                        </ToggleGroup>
                      </div>
                    }
                  />
                )}
              </div>
            )}
          </WorkspacePageContainer>
        </ScrollArea>
      </div>
      {
        <UsageModelDialogHost
          models={merged.models}
          environments={shown?.environments ?? selectedEnvironments}
          metric={metric}
          chartWindow={{
            days,
            hours,
            resolution: shownHourly ? "hour" : "day",
            timeZone: shownWindow.timeZone,
            referenceTime: shownWindow.untilTime,
            hour12,
          }}
          onSetPrice={(model) => setPriceDialog({ model })}
        />
      }
      {priceDialog ? (
        <UsagePriceOverrides
          usage={environments}
          initialSelectedEnvironmentIds={selectedEnvironmentIds}
          initialModel={priceDialog.model}
          onOpenChange={(open) => {
            if (!open) setPriceDialog(null);
          }}
        />
      ) : null}
    </AppRouteModal>
  );
}

function UsageOverview({
  merged,
  shownWindow,
  hour12,
  days,
  hours,
  showingKept,
  metric,
  windowLabel,
  showBreakdown,
  selectedEnvironments,
  hiddenProviders,
  refreshingUsage,
  showChatGptSharing,
  onSelectModel,
  spendUnitToggle,
}: {
  readonly merged: MergedUsage;
  readonly shownWindow: UsageSummaryInput;
  readonly hour12: boolean;
  readonly days: readonly string[];
  readonly hours: readonly string[];
  readonly showingKept: boolean;
  readonly metric: "tokens" | "cost";
  readonly windowLabel: string;
  /** The model and day table, for the all-providers page. */
  readonly showBreakdown: boolean;
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly refreshingUsage: boolean;
  readonly showChatGptSharing: boolean;
  readonly onSelectModel: (key: string) => void;
  readonly spendUnitToggle: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const [breakdown, setBreakdown] = useState<"model" | "time">("model");
  const shownHourly = shownWindow.resolution === "hour";
  const loading = usageLoading(showingKept, selectedEnvironments, refreshingUsage, hiddenProviders);
  // Copy the primitive; JSX reads of loading.partial would merge all derivations into one compiler cache
  // scope.
  const loadingPartial = loading.partial === true;
  const loadingProviders = new Set(
    PROVIDER_ORDER.filter((provider) => loading.everyProvider || loading.providers.has(provider)),
  );
  const providersWithData = new Set(providersWithUsage(merged.providers));
  // Only loading.providers excludes hidden providers without data. Filter a fresh array so the compiler can
  // cache independently.
  const activeProviders = [...PROVIDER_ORDER].filter(
    (provider) => providersWithData.has(provider) || loading.providers.has(provider),
  );
  const chartLoadingProviders = new Set(
    activeProviders.filter((provider) => loadingProviders.has(provider)),
  );
  const sourceMessages = usageSourceMessages(
    selectedEnvironments.flatMap(
      (environment) =>
        environment.summary?.sources.filter(
          (source) => !hiddenProviders.has(source.fingerprint.provider),
        ) ?? [],
    ),
    m,
  );
  const breakdownPeriods: readonly (DailyTotals | HourlyTotals)[] = (
    shownHourly ? merged.hourly : merged.daily
  ).toReversed();
  const breakdownModels =
    breakdown === "model" && metric === "tokens"
      ? sortModelsByTokens(merged.models)
      : merged.models;
  const breakdownPeak = breakdownModels.reduce(
    (peak, model) => Math.max(peak, metric === "tokens" ? model.totalTokens : model.costUsd),
    0,
  );
  const rankedProviders = rankProvidersByMetric(activeProviders, merged.providers, metric);
  const unpricedShare = formatPercent(merged.costQuality.unpricedShare, undefined, locale);

  return (
    // Personal build: sections and cards from `page/PageSection`, like Usage → Limits.
    <div aria-busy={loadingPartial} className="flex flex-col gap-8">
      {sourceMessages.map((message) => (
        <PageMessage key={message}>{message}</PageMessage>
      ))}
      <PageSection
        title={`${shownHourly ? "Hourly" : "Daily"} ${metric === "tokens" ? "processed tokens" : "cost"}`}
        description={windowLabel}
        action={spendUnitToggle}
      >
        <PageCard>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
            <div className="flex min-w-0 flex-col gap-5">
              <div className="flex flex-col gap-1">
                <span
                  className={cn(
                    "text-4xl font-semibold tracking-tight text-foreground tabular-nums",
                    figureClass(loadingPartial),
                  )}
                >
                  {metric === "cost"
                    ? formatUsd(merged.costUsd, locale)
                    : formatTokens(merged.totalTokens, locale)}
                </span>
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <span>
                    <span className={figureClass(loadingPartial)}>
                      {gt`${plural(
                        { count: merged.sessions },
                        {
                          one: part`${{ formatted: formatCount(merged.sessions, locale) }} session`,
                          other: part`${{ formatted: formatCount(merged.sessions, locale) }} sessions`,
                        },
                      )}`}
                    </span>
                    {metric === "cost" && " · API estimate"}
                  </span>
                  {metric === "cost" && merged.costQuality.unpricedShare > 0 && (
                    <Popover>
                      <PopoverTrigger
                        openOnHover
                        render={<InlineButton tone="muted" />}
                        aria-label="Unpriced usage details"
                      >
                        <InfoIcon className="size-3" aria-hidden />
                      </PopoverTrigger>
                      <PopoverPopup side="top" tooltipStyle>
                        <T>
                          API estimate excludes <Var>{unpricedShare}</Var> unpriced records.
                        </T>
                      </PopoverPopup>
                    </Popover>
                  )}
                </span>
              </div>

              {showChatGptSharing ? (
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>ChatGPT shared usage</span>
                  <ChatGptUsageButton size="xs" />
                </div>
              ) : null}

              {(rankedProviders.length > 1 ? rankedProviders : []).map((provider) => {
                const totals = merged.providers.find((entry) => entry.provider === provider);
                const share =
                  metric === "cost" ? (totals?.costShare ?? 0) : (totals?.tokenShare ?? 0);
                const providerSessions = totals?.sessions ?? 0;
                const formatted = formatCount(providerSessions, locale);
                const sessionLabel = gt`${plural(
                  { count: providerSessions },
                  { one: part`${{ formatted }} session`, other: part`${{ formatted }} sessions` },
                )}`;
                const providerLoading = loadingProviders.has(provider);
                const awaitingData = providerLoading && !providersWithData.has(provider);
                return (
                  <div key={provider} className="flex flex-col gap-1">
                    <div className="flex items-baseline justify-between gap-4">
                      <span className="flex min-w-0 items-center gap-2 text-sm text-foreground">
                        <span
                          aria-hidden
                          className="size-2 shrink-0 rounded-full"
                          style={{
                            backgroundColor: PROVIDER_PRESENTATION[provider].color,
                          }}
                        />
                        <ProviderMark provider={provider} className="size-4" />
                        <span className="flex min-w-0 items-baseline gap-1.5">
                          <span className="truncate">{PROVIDER_PRESENTATION[provider].label}</span>
                          <span
                            className={cn(
                              "shrink-0 whitespace-nowrap text-2xs text-muted-foreground tabular-nums",
                              figureClass(providerLoading),
                              awaitingData && "invisible",
                            )}
                          >
                            {sessionLabel}
                          </span>
                        </span>
                      </span>
                      <span
                        className={cn(
                          "shrink-0 text-sm font-medium text-foreground tabular-nums",
                          figureClass(providerLoading),
                        )}
                      >
                        {awaitingData
                          ? "-"
                          : metric === "cost"
                            ? formatUsd(totals?.costUsd ?? 0, locale)
                            : formatTokens(totals?.totalTokens ?? 0, locale)}
                      </span>
                    </div>
                    <span
                      className={cn(
                        "text-xs text-muted-foreground",
                        figureClass(providerLoading),
                        awaitingData && "invisible",
                      )}
                    >
                      {metric === "cost"
                        ? gt`${{ share: formatPercent(share, undefined, locale) }} of cost · ${{ tokens: formatTokens(totals?.totalTokens ?? 0, locale) }} ${plural(
                            { n: Math.round(totals?.totalTokens ?? 0) },
                            {
                              one: "token",
                              other: "tokens",
                            },
                          )}`
                        : gt`${{ share: formatPercent(share, undefined, locale) }} of tokens · ${{ cost: formatUsd(totals?.costUsd ?? 0, locale) }}`}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="flex min-w-0 flex-col gap-3">
              <UsageProviderChart
                providers={activeProviders}
                loadingProviders={chartLoadingProviders}
                days={days}
                daily={merged.daily}
                hours={hours}
                hourly={merged.hourly}
                metric={metric}
                referenceTime={shownWindow.untilTime}
                resolution={shownHourly ? "hour" : "day"}
                timeZone={shownWindow.timeZone}
                hour12={hour12}
              />
            </div>
          </div>
        </PageCard>
      </PageSection>

      <PageSection title="Totals">
        <PageCard>
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-5">
            <Metric
              loading={loadingPartial}
              label="Processed tokens"
              value={formatTokens(merged.totalTokens, locale)}
            />
            <Metric
              loading={loadingPartial}
              label="Cached input"
              value={formatTokens(merged.cachedInputTokens, locale)}
            />
            <Metric
              loading={loadingPartial}
              label="Uncached input"
              value={formatTokens(merged.uncachedInputTokens, locale)}
            />
            <Metric
              loading={loadingPartial}
              label="Output"
              value={formatTokens(merged.outputTokens, locale)}
            />
            <Metric
              loading={loadingPartial}
              label="Cache savings"
              value={formatCacheSavings(merged.costQuality, m, locale)}
            />
          </div>

          {merged.totalTokens > 0 ? (
            <div
              className={cn(
                "mt-4 grid gap-x-12 gap-y-6 border-t border-border/50 pt-4 lg:grid-cols-2",
                figureClass(loadingPartial),
              )}
            >
              {metric === "tokens" ? (
                <UsageShareBar
                  label="Tokens by type"
                  segments={tokenTypeSegments(merged)}
                  format={(value) => formatTokens(value, locale)}
                />
              ) : (
                <>
                  <UsageShareBar
                    label="Cost by type"
                    segments={costTypeSegments(merged.categoryCost)}
                    format={(value: number) => formatUsd(value, locale)}
                  />
                  {merged.speedCost.fast + merged.speedCost.ultrafast > 0 ? (
                    <UsageShareBar
                      label="Cost by speed"
                      segments={speedCostSegments(merged.speedCost)}
                      format={(value: number) => formatUsd(value, locale)}
                      aside={<SpeedPremium premiumUsd={merged.speedCost.premium} />}
                    />
                  ) : null}
                </>
              )}
            </div>
          ) : null}
        </PageCard>
      </PageSection>

      {showBreakdown ? (
        <PageSection
          title="Breakdown"
          action={
            <ToggleGroup
              aria-label="Usage breakdown"
              variant="segmented"
              value={[breakdown]}
              onValueChange={(next) => {
                const value = next[0];
                if (value === "model" || value === "time") setBreakdown(value);
              }}
            >
              {(
                [
                  { value: "model", label: "Model" },
                  { value: "time", label: shownHourly ? "Hour" : "Day" },
                ] as const
              ).map((option) => (
                <Toggle key={option.value} value={option.value}>
                  {option.label}
                </Toggle>
              ))}
            </ToggleGroup>
          }
        >
          <PageCard flush>
            {breakdown === "model" ? (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-right text-xs text-muted-foreground">
                    <th className="py-2 pr-3 pl-3 text-left font-normal sm:pl-4">#</th>
                    <th className="w-full py-2 text-left font-normal">Model</th>
                    <th className="py-2 pl-6 font-normal">Cost</th>
                    <th className="hidden py-2 pl-6 font-normal sm:table-cell">Share</th>
                    <th className="py-2 pr-3 pl-6 font-normal sm:pr-4">Tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {breakdownModels.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-muted-foreground">
                        No activity in this window.
                      </td>
                    </tr>
                  ) : (
                    breakdownModels.map((model, index) => {
                      const key = `${model.provider}:${model.model}`;
                      const value = metric === "tokens" ? model.totalTokens : model.costUsd;
                      const hasBar = value > 0 && breakdownPeak > 0;
                      const share = modelShare(model, metric === "tokens" ? "tokens" : "cost");
                      const rowFigures = figureClass(loadingProviders.has(model.provider));
                      return (
                        <tr
                          key={key}
                          className="relative border-b border-border/50 text-right last:border-b-0 whitespace-nowrap text-muted-foreground tabular-nums transition-colors hover:bg-muted/50 has-focus-visible:bg-muted/50"
                        >
                          <td className="py-2.5 pr-3 pl-3 text-left text-xs sm:pl-4">
                            {index + 1}
                          </td>
                          <td className="py-2.5 text-left whitespace-normal">
                            <button
                              type="button"
                              onClick={() => onSelectModel(key)}
                              className={cn(
                                "flex items-center gap-2 text-left text-foreground outline-none after:absolute after:inset-0",
                                !hasBar && "py-1",
                              )}
                            >
                              <ProviderMark provider={model.provider} className="size-3.5" />
                              {model.model}
                            </button>
                            {hasBar ? (
                              <div aria-hidden className={cn("mt-1.5 h-0.5 max-w-48", rowFigures)}>
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `max(0.5rem, ${(value / breakdownPeak) * 100}%)`,
                                    backgroundColor: PROVIDER_PRESENTATION[model.provider].color,
                                  }}
                                />
                              </div>
                            ) : null}
                          </td>
                          <td className={cn("py-2.5 pl-6 text-foreground", rowFigures)}>
                            {isModelCostUnknown(model) ? (
                              <span className="text-muted-foreground">Unpriced</span>
                            ) : (
                              formatUsd(model.costUsd, locale)
                            )}
                          </td>
                          <td className={cn("hidden py-2.5 pl-6 sm:table-cell", rowFigures)}>
                            {share === null ? "" : formatPercent(share, undefined, locale)}
                          </td>
                          <td className={cn("py-2.5 pr-3 pl-6 sm:pr-4", rowFigures)}>
                            {formatTokens(model.totalTokens, locale)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            ) : (
              <div
                className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                role="region"
                aria-label="Usage breakdown by time"
                tabIndex={0}
              >
                <table className="w-full text-sm whitespace-nowrap">
                  <colgroup>
                    <col className="w-2/5" />
                  </colgroup>
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted-foreground">
                      <th className="py-2 pl-3 font-normal sm:pl-4">
                        {shownHourly ? "Hour" : "Day"}
                      </th>
                      {activeProviders.map((provider) => (
                        <th key={provider} className="py-2 pl-4 text-right font-normal">
                          {PROVIDER_PRESENTATION[provider].label}
                        </th>
                      ))}
                      <th className="py-2 pl-4 text-right font-normal">Total</th>
                      <th className="py-2 pr-3 pl-4 text-right font-normal sm:pr-4">Tokens</th>
                    </tr>
                  </thead>
                  <tbody>
                    {breakdownPeriods.length === 0 ? (
                      <tr>
                        <td
                          colSpan={activeProviders.length + 3}
                          className="py-6 text-center text-muted-foreground"
                        >
                          No activity in this window.
                        </td>
                      </tr>
                    ) : (
                      breakdownPeriods.map((period) => (
                        <tr
                          key={"hourStart" in period ? period.hourStart : period.day}
                          className="border-b border-border/50 transition-colors last:border-b-0 hover:bg-muted/50"
                        >
                          <td className="py-2 pl-3 text-foreground sm:pl-4">
                            {"hourStart" in period
                              ? formatHourShort(
                                  period.hourStart,
                                  shownWindow.timeZone,
                                  hour12,
                                  locale,
                                )
                              : formatDayShort(period.day, locale)}
                          </td>
                          {activeProviders.map((provider) => (
                            <td
                              key={provider}
                              className={cn(
                                "py-2 pl-4 text-right text-muted-foreground tabular-nums",
                                figureClass(loadingProviders.has(provider)),
                              )}
                            >
                              {formatUsd(period.byProvider.get(provider)?.costUsd ?? 0, locale)}
                            </td>
                          ))}
                          <td
                            className={cn(
                              "py-2 pl-4 text-right text-foreground tabular-nums",
                              figureClass(loadingPartial),
                            )}
                          >
                            {formatUsd(period.costUsd, locale)}
                          </td>
                          <td
                            className={cn(
                              "py-2 pr-3 pl-4 text-right text-muted-foreground tabular-nums sm:pr-4",
                              figureClass(loadingPartial),
                            )}
                          >
                            {formatTokens(period.totalTokens, locale)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </PageCard>
        </PageSection>
      ) : null}
    </div>
  );
}

function viewLabel(view: string): string {
  if (view === "all") return "All providers";
  return (
    Object.values(PROVIDER_PRESENTATION).find((entry) => entry.driverKind === view)?.label ?? view
  );
}

function ProviderMark({
  provider,
  className,
}: {
  readonly provider: UsageProviderKind;
  readonly className: string;
}) {
  const presentation = PROVIDER_PRESENTATION[provider];
  return (
    <ProviderInstanceIcon
      driverKind={presentation.driverKind}
      displayName={presentation.label}
      iconClassName={className}
    />
  );
}

function figureClass(loading: boolean) {
  return cn("transition-opacity", loading && "opacity-40 delay-150");
}

function Metric({
  label,
  value,
  loading,
}: {
  readonly label: string;
  readonly value: string;
  readonly loading: boolean;
}) {
  return <PageStat label={label} value={value} className={figureClass(loading)} />;
}

function UsageCoverageNotice({
  environments,
  duplicateSources,
  contractMismatches,
}: {
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly duplicateSources: readonly string[];
  readonly contractMismatches: MergedUsage["contractMismatches"];
}) {
  const gt = useGT();
  const m = useMessages();
  const failed = environments.filter((environment) => environment.error !== null);
  const mismatchByEnvironment = new Map(
    contractMismatches.map((mismatch) => [mismatch.environmentId, mismatch]),
  );
  const incompatible = environments.flatMap((environment) => {
    const mismatch = mismatchByEnvironment.get(environment.environmentId);
    return mismatch === undefined ? [] : [{ environment, mismatch }];
  });
  if (failed.length === 0 && incompatible.length === 0 && duplicateSources.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-1 border-t border-border px-2 py-2 text-xs text-muted-foreground">
      {failed.map((environment) => (
        <span key={environment.label}>
          {gt`${{ environment: environment.label }}: ${{ error: environment.error }}`}
        </span>
      ))}
      {incompatible.map(({ environment, mismatch }) => (
        <span key={environment.environmentId}>
          {formatUsageContractMismatch(environment.label, mismatch, m)}
        </span>
      ))}
      {duplicateSources.length > 0 ? (
        <span>
          {gt`Counted once across environments sharing a transcript directory: ${{ sources: duplicateSources.join(", ") }}`}
        </span>
      ) : null}
    </div>
  );
}

function UsageEnvironmentFilter({
  environments,
  selectedEnvironments,
  selectedEnvironmentIds,
  onSelectionChange,
  showUsageStatus,
  refreshing,
  isPartial,
  duplicateSources,
  contractMismatches,
}: {
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly onSelectionChange: (ids: ReadonlySet<EnvironmentId> | null) => void;
  readonly showUsageStatus: boolean;
  readonly refreshing: boolean;
  readonly isPartial: boolean;
  readonly duplicateSources: readonly string[];
  readonly contractMismatches: MergedUsage["contractMismatches"];
}) {
  const gt = useGT();
  const m = useMessages();
  const [menuOpen, setMenuOpen] = useState(false);
  const setEnvironmentPinned = useSetEnvironmentPinned();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const pinShortcutLabel = shortcutLabelForCommand(keybindings, "thread.pin");
  const orderedEnvironments = useOrderWhileOpen(
    environments,
    (environment) => environment.environmentId,
    menuOpen,
  );
  const allSelected = selectedEnvironmentIds === null;
  const label = allSelected
    ? "All computers"
    : selectedEnvironments.length === 1
      ? selectedEnvironments[0]!.label
      : `${selectedEnvironments.length} computers`;
  const hasIssue =
    selectedEnvironments.some((environment) => environment.error !== null) ||
    contractMismatches.length > 0;

  return (
    <Menu open={menuOpen} onOpenChange={setMenuOpen}>
      <MenuTrigger render={<InlineButton />} className="group/usage-environment min-w-0 max-w-full">
        <WorkspaceBreadcrumbText>{label}</WorkspaceBreadcrumbText>
        <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">
          {showUsageStatus && hasIssue ? (
            <CircleAlertIcon
              className="size-3.5 text-warning-foreground"
              aria-label="Some computers could not report usage"
            />
          ) : (
            <ChevronDownIcon
              className="size-3.5 opacity-60 transition-opacity group-hover/usage-environment:opacity-100 group-focus-visible/usage-environment:opacity-100 group-data-popup-open/usage-environment:opacity-100"
              aria-hidden
            />
          )}
        </span>
      </MenuTrigger>
      <MenuPopup
        align="start"
        onKeyDown={(event) =>
          handleHighlightedPinKeyDown(
            event,
            keybindings,
            orderedEnvironments,
            (environment) => environment.environmentId,
            (environment) => setEnvironmentPinned(environment.environmentId, !environment.pinned),
          )
        }
      >
        <MenuCheckboxItem
          checked={allSelected}
          closeOnClick={false}
          onCheckedChange={(checked) => onSelectionChange(checked ? null : new Set())}
        >
          All computers
        </MenuCheckboxItem>
        <MenuSeparator />
        {orderedEnvironments.map((environment, index) => {
          const checked =
            selectedEnvironmentIds === null ||
            selectedEnvironmentIds.has(environment.environmentId);
          const progress = usageEnvironmentProgress(environment, refreshing);
          const status =
            environment.error !== null
              ? gt`Unavailable`
              : environment.summary !== null &&
                  !isCompatibleUsageContractVersion(
                    environment.summary.contractVersion,
                    USAGE_CONTRACT_VERSION,
                  )
                ? gt`Update required`
                : !environment.isConnected
                  ? gt`Connecting…`
                  : progress.phase === "loading"
                    ? gt`Scanning…`
                    : progress.phase === "stale"
                      ? gt`Refreshing…`
                      : progress.phase === "partway"
                        ? updatingProvidersLabel(progress.providers, providerLabel, m)
                        : gt({ context: "environment usage status" })`Ready`;
          const showPinnedBreak = isPinnedSectionBoundary(
            orderedEnvironments,
            index,
            (candidate) => candidate.pinned,
          );
          return (
            <Fragment key={environment.environmentId}>
              {showPinnedBreak ? <MenuSeparator /> : null}
              <MenuCheckboxItem
                data-pin-item-id={environment.environmentId}
                checked={checked}
                closeOnClick={false}
                onCheckedChange={(nextChecked) => {
                  const next = new Set(selectedEnvironments.map((entry) => entry.environmentId));
                  if (nextChecked) next.add(environment.environmentId);
                  else next.delete(environment.environmentId);
                  onSelectionChange(next.size === environments.length ? null : next);
                }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span dir="auto" className="min-w-0 flex-1 truncate">
                    {environment.label}
                  </span>
                  {showUsageStatus ? (
                    <span
                      className={cn(
                        "shrink-0 text-xs text-muted-foreground",
                        environment.error !== null && "text-destructive",
                      )}
                    >
                      {status}
                    </span>
                  ) : null}
                  <ProjectPinButton
                    name={environment.label}
                    pinned={environment.pinned}
                    shortcutLabel={pinShortcutLabel}
                    onToggle={() =>
                      setEnvironmentPinned(environment.environmentId, !environment.pinned)
                    }
                  />
                </span>
              </MenuCheckboxItem>
            </Fragment>
          );
        })}
        {environments.length === 0 ? (
          <p className="px-2 py-2 text-xs text-muted-foreground">No computers connected.</p>
        ) : null}
        {showUsageStatus && isPartial ? (
          <p className="px-2 py-2 text-xs text-muted-foreground">
            Totals are partial while selected computers scan.
          </p>
        ) : null}
        {showUsageStatus ? (
          <UsageCoverageNotice
            environments={selectedEnvironments}
            duplicateSources={duplicateSources}
            contractMismatches={contractMismatches}
          />
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

function UsageSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-8">
      <PageSection
        title={<Skeleton className="h-5 w-32" />}
        action={<Skeleton shape="card" className="h-7 w-32" />}
      >
        <PageCard>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
            <div className="flex flex-col gap-5">
              <div className="flex flex-col gap-1">
                <Skeleton className="h-10 w-36" />
                <Skeleton className="h-4 w-32" />
              </div>
              {PROVIDER_ORDER.map((provider) => (
                <div key={provider} className="flex flex-col gap-1">
                  <div className="flex min-h-5 items-center justify-between gap-4">
                    <span className="flex items-center gap-2">
                      <Skeleton shape="pill" className="size-2 shrink-0" />
                      <Skeleton shape="pill" className="size-4 shrink-0" />
                      <Skeleton className="h-3.5 w-20" />
                    </span>
                    <Skeleton className="h-3.5 w-14" />
                  </div>
                  <Skeleton className="h-4 w-36" />
                </div>
              ))}
            </div>
            <div className="flex flex-col gap-1">
              <Skeleton className="ml-16 h-56" />
              <Skeleton className="ml-16 h-4" />
            </div>
          </div>
        </PageCard>
      </PageSection>

      <PageSection title="Totals">
        <PageCard>
          <MetricSkeletons
            labels={[
              "Processed tokens",
              "Cached input",
              "Uncached input",
              "Output",
              "Cache savings",
            ]}
          />
        </PageCard>
      </PageSection>

      <PageSection title="Breakdown" action={<Skeleton shape="card" className="h-7 w-28" />}>
        <PageCard>
          <Skeleton className="h-44" />
        </PageCard>
      </PageSection>
    </div>
  );
}

function MetricSkeletons({ labels }: { readonly labels: readonly string[] }) {
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-5">
      {labels.map((label) => (
        <PageStat key={label} label={label} value={<Skeleton className="my-0.5 h-6 w-16" />} />
      ))}
    </div>
  );
}
