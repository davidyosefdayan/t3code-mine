import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import type { ScreenTimeLockStyle, ScreenTimeRule } from "@t3tools/contracts/screenTime";
import {
  ArrowRightIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  HourglassIcon,
  KeyboardIcon,
  LockIcon,
  PlusIcon,
  TimerIcon,
  Trash2Icon,
} from "lucide-react";
import { T, useGT, Var } from "gt-react";
import { useState, type ReactNode } from "react";

import { useSortedProjectGroups } from "../components/CommandPaletteLookups";
import { SettingsPageContainer, SettingsSection } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../components/ui/menu";
import { Switch } from "../components/ui/switch";
import { updateClientSettings, useClientSettings } from "../hooks/useSettings";
import { cn, randomUUID } from "../lib/utils";
import { formatTimeOfDay } from "../timestampFormat";
import { lockedHoursLength, ruleLockReason, screenTimeRuleLabel } from "./screenTime.logic";
import { useScreenTimeNow } from "./useScreenTimeNow";
import { useDefaultScreenTimeCopy, WaitToOpen } from "./ScreenTimeLockScreen";
import { ChipChoice, ChoiceCards, DayPicker, DayTimeline, UsageBar } from "./ScreenTimeVisuals";
import {
  forgetScreenTimeRule,
  lockScreenTimeRuleNow,
  useScreenTimeStates,
  openScreenTimeSettings,
  SCREEN_TIME_SETTINGS_ID,
} from "./screenTimeStore";

const DAILY_LIMIT_CHOICES = [10, 15, 30, 45, 60, 90, 120, 180];
const WAIT_CHOICES = [10, 30, 60, 120, 300, 600];
const OPEN_FOR_CHOICES = [5, 10, 15, 30, 60];
const EMPTY_ENVIRONMENT_LABELS = new Map();
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

export function minutesLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

function secondsLabel(seconds: number): string {
  return seconds < 60 ? `${seconds} s` : minutesLabel(Math.round(seconds / 60));
}

function saveRules(rules: ReadonlyArray<ScreenTimeRule>) {
  void updateClientSettings({ screenTimeRules: rules });
}

function newBlock(): ScreenTimeRule {
  return {
    id: randomUUID(),
    name: "",
    enabled: true,
    scope: "projects",
    projects: [],
    days: EVERY_DAY,
    when: { kind: "daily-limit", minutes: 15 },
    lockStyle: "wait",
    waitSeconds: 30,
    unlockMinutes: 15,
    message: "",
    phrase: "",
  };
}

function clockLabel(epochMs: number, timestampFormat: Parameters<typeof formatTimeOfDay>[1]) {
  const date = new Date(epochMs);
  const time = `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
  return formatTimeOfDay(time, timestampFormat);
}

const SETTINGS_WAIT_CHOICES = [0, 30, 60, 300, 900, 1800];

export function ScreenTimeSettingsPanel() {
  const gt = useGT();
  const rules = useClientSettings((settings) => settings.screenTimeRules);
  const settingsWaitSeconds = useClientSettings(
    (settings) => settings.screenTimeSettingsWaitSeconds,
  );
  const states = useScreenTimeStates();
  const now = useScreenTimeNow(rules.length > 0);
  const add = () => saveRules([...rules, newBlock()]);
  const blocking = rules.some(
    (rule) => rule.enabled && ruleLockReason(rule, states[rule.id], now) !== null,
  );
  const settingsOpen = (states[SCREEN_TIME_SETTINGS_ID]?.openUntil ?? 0) > now;
  // Judged on arrival, so a block that starts while you set it up doesn't lock you out mid-edit.
  const [lockedOnArrival] = useState(() => blocking && settingsWaitSeconds > 0);

  // A block you could switch off right away would be no block at all.
  if (lockedOnArrival && !settingsOpen) {
    return (
      <SettingsPageContainer>
        <div className="flex flex-col items-center gap-5 py-16 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-muted">
            <LockIcon className="size-5 text-muted-foreground" />
          </span>
          <div className="space-y-1.5">
            <h2 className="text-xl font-semibold">
              <T>Screen time settings are locked</T>
            </h2>
            <p className="max-w-sm text-sm text-muted-foreground">
              <T>A block is on right now. Wait to change your blocks, or come back when it ends.</T>
            </p>
          </div>
          <WaitToOpen
            waitSeconds={settingsWaitSeconds}
            openForMinutes={10}
            ownerWindow={window}
            onOpen={(at) => openScreenTimeSettings(at)}
          />
        </div>
      </SettingsPageContainer>
    );
  }

  return (
    <SettingsPageContainer>
      <SettingsSection
        id="screen-time"
        title={gt`Screen time`}
        description={gt`A block covers some projects or everything, after a daily time limit or during set hours. For both on the same projects, add two blocks. Saved on this device.`}
        headerAction={
          <Button size="xs" variant="outline" onClick={add}>
            <PlusIcon />
            <T>Add block</T>
          </Button>
        }
        variant="plain"
      >
        {rules.length === 0 ? (
          <button
            type="button"
            onClick={add}
            className="flex w-full flex-col items-center gap-3 rounded-xl border border-dashed border-border/70 px-4 py-10 text-center transition-colors hover:bg-muted/30"
          >
            <span className="grid size-11 place-items-center rounded-full bg-muted">
              <HourglassIcon className="size-5 text-muted-foreground" />
            </span>
            <span className="text-sm font-medium">
              <T>No blocks yet</T>
            </span>
            <span className="max-w-sm text-xs text-muted-foreground">
              <T>
                Add a block to limit a project to a few minutes a day, or to keep the app closed at
                night.
              </T>
            </span>
          </button>
        ) : (
          <></>
        )}
      </SettingsSection>
      {rules.map((rule) => (
        <ScreenTimeBlockCard
          key={rule.id}
          rule={rule}
          onChange={(next) =>
            saveRules(rules.map((entry) => (entry.id === rule.id ? next : entry)))
          }
          onDelete={() => {
            saveRules(rules.filter((entry) => entry.id !== rule.id));
            forgetScreenTimeRule(rule.id);
          }}
        />
      ))}
      {rules.length > 0 ? (
        <SettingsSection
          title={gt`Changing blocks`}
          description={gt`While a block is on, this page opens only after a wait. Make it longer than your blocks' waits, so coming here is never the easy way in.`}
        >
          <div className="px-4 py-4">
            <ChipChoice
              label={gt`Wait to change blocks`}
              value={settingsWaitSeconds}
              choices={SETTINGS_WAIT_CHOICES}
              format={(seconds) => (seconds === 0 ? gt`No wait` : secondsLabel(seconds))}
              onChange={(seconds) =>
                void updateClientSettings({ screenTimeSettingsWaitSeconds: seconds })
              }
            />
          </div>
        </SettingsSection>
      ) : null}
    </SettingsPageContainer>
  );
}

function Panel({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-3 px-4 py-4">
      <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </div>
      {children}
    </div>
  );
}

function ScreenTimeBlockCard({
  rule,
  onChange,
  onDelete,
}: {
  rule: ScreenTimeRule;
  onChange: (rule: ScreenTimeRule) => void;
  onDelete: () => void;
}) {
  const gt = useGT();
  const defaults = useDefaultScreenTimeCopy();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const states = useScreenTimeStates();
  const now = useScreenTimeNow(true);
  const state = states[rule.id];
  const usedMs = state?.usedMs ?? 0;
  const usedMinutes = Math.floor(usedMs / 60_000);
  const openUntil =
    state !== undefined && state.openUntil > now
      ? clockLabel(state.openUntil, timestampFormat)
      : null;
  const blockedNow = rule.enabled ? ruleLockReason(rule, state, now) !== null : false;
  const patch = (fields: Partial<ScreenTimeRule>) => onChange({ ...rule, ...fields });
  const { when } = rule;
  const nowDate = new Date(now);
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
  const hourLabel = (hour: number) =>
    formatTimeOfDay(`${hour}:00`, timestampFormat).replace(/:00(?=\D|$)/, "");

  const target = screenTimeRuleLabel({ ...rule, name: "" }, gt`Everything`) || gt`New block`;
  const condition =
    when.kind === "daily-limit"
      ? gt`${{ limit: minutesLabel(when.minutes) }} a day`
      : `${formatTimeOfDay(when.start, timestampFormat)} – ${formatTimeOfDay(when.end, timestampFormat)}`;
  const title = rule.name.trim() || target;

  const lockStyles: ReadonlyArray<{
    value: ScreenTimeLockStyle;
    icon: ReactNode;
    title: string;
    detail: string;
  }> = [
    {
      value: "wait",
      icon: <TimerIcon />,
      title: gt`Wait`,
      detail: gt`A countdown that starts over if you leave the window.`,
    },
    {
      value: "phrase",
      icon: <KeyboardIcon />,
      title: gt`Type a phrase`,
      detail: gt`Type it out by hand. Pasting doesn't work.`,
    },
    {
      value: "block",
      icon: <LockIcon />,
      title: gt`No way in`,
      detail: gt`Stays blocked until the time is over.`,
    },
  ];

  return (
    <SettingsSection
      title={
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{title}</span>
          <span className="truncate text-sm font-normal text-muted-foreground">{condition}</span>
        </span>
      }
      icon={
        <span
          className={cn(
            "grid size-7 place-items-center rounded-lg",
            blockedNow && rule.enabled ? "bg-primary text-primary-foreground" : "bg-muted",
          )}
        >
          {when.kind === "daily-limit" ? (
            <HourglassIcon className="size-4" />
          ) : (
            <CalendarClockIcon className="size-4" />
          )}
        </span>
      }
      titleAction={
        !rule.enabled ? (
          <StatusPill tone="muted">
            <T>Off</T>
          </StatusPill>
        ) : openUntil !== null ? (
          <StatusPill tone="open">
            <T>
              Open until <Var>{openUntil}</Var>
            </T>
          </StatusPill>
        ) : blockedNow ? (
          <StatusPill tone="blocked">
            <LockIcon className="me-1 inline size-3 -translate-y-px" />
            <T>Blocking now</T>
          </StatusPill>
        ) : null
      }
      headerAction={
        <div className="flex items-center gap-2">
          {openUntil !== null ? (
            <Button size="xs" variant="ghost" onClick={() => lockScreenTimeRuleNow(rule.id)}>
              <T>Block now</T>
            </Button>
          ) : null}
          <Switch
            checked={rule.enabled}
            onCheckedChange={(checked) => patch({ enabled: Boolean(checked) })}
            aria-label={gt`Turn this block on`}
          />
          <Button size="icon-xs" variant="ghost" aria-label={gt`Delete block`} onClick={onDelete}>
            <Trash2Icon />
          </Button>
        </div>
      }
    >
      <Panel label={gt`Block`}>
        <div className="flex flex-wrap items-center gap-1.5">
          {rule.scope === "app" ? (
            <span className="rounded-full bg-muted px-3 py-1 text-sm">
              <T>Everything</T>
            </span>
          ) : (
            rule.projects.map((project) => (
              <span key={project.keys[0]} className="rounded-full bg-muted px-3 py-1 text-sm">
                {project.label}
              </span>
            ))
          )}
          <TargetPicker rule={rule} onChange={patch} />
        </div>
      </Panel>

      <Panel label={gt`When`}>
        <div className="inline-flex rounded-lg bg-muted/60 p-0.5" role="tablist">
          {(
            [
              ["daily-limit", gt`Daily time limit`, <HourglassIcon key="i" />],
              ["hours", gt`Set hours`, <CalendarClockIcon key="i" />],
            ] as const
          ).map(([kind, label, icon]) => (
            <button
              key={kind}
              type="button"
              role="tab"
              aria-selected={when.kind === kind}
              onClick={() => {
                if (when.kind === kind) return;
                patch({
                  when:
                    kind === "daily-limit"
                      ? { kind, minutes: 15 }
                      : { kind, start: "23:00", end: "07:00" },
                });
              }}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors [&_svg]:size-3.5",
                when.kind === kind
                  ? "bg-background text-foreground shadow-sm ring-1 ring-border"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {icon}
              {label}
            </button>
          ))}
        </div>

        {when.kind === "daily-limit" ? (
          <div className="space-y-3">
            <div className="flex items-end justify-between gap-4">
              <div className="text-2xl font-semibold tabular-nums">
                {minutesLabel(when.minutes)}
                <span className="ms-1.5 text-sm font-normal text-muted-foreground">
                  <T>a day</T>
                </span>
              </div>
              <div className="text-xs text-muted-foreground tabular-nums">
                {gt`${{ usedMinutes }} min used today`}
              </div>
            </div>
            <UsageBar usedMs={usedMs} limitMinutes={when.minutes} />
            <ChipChoice
              label={gt`Daily time limit`}
              value={when.minutes}
              choices={DAILY_LIMIT_CHOICES}
              format={minutesLabel}
              onChange={(minutes) => patch({ when: { kind: "daily-limit", minutes } })}
            />
            <p className="text-xs text-muted-foreground">
              <T>Time counts while a blocked chat is open and the window is in front.</T>
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <BigTime
                label={gt`From`}
                value={when.start}
                onChange={(start) => patch({ when: { ...when, start } })}
              />
              <ArrowRightIcon className="mt-4 size-4 text-muted-foreground" />
              <BigTime
                label={gt`To`}
                value={when.end}
                onChange={(end) => patch({ when: { ...when, end } })}
              />
              <div className="mt-4 ms-auto rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground tabular-nums">
                {gt`${{ length: minutesLabel(lockedHoursLength(when)) }} blocked`}
              </div>
            </div>
            <DayTimeline
              start={when.start}
              end={when.end}
              nowMinutes={nowMinutes}
              active={blockedNow}
              hourLabel={hourLabel}
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <DayPicker days={rule.days} onChange={(days) => patch({ days })} />
          <span className="text-xs text-muted-foreground">
            <DaysSummary days={rule.days} />
          </span>
        </div>
      </Panel>

      <Panel label={gt`Getting past it`}>
        <ChoiceCards
          label={gt`Getting past it`}
          value={rule.lockStyle}
          options={lockStyles}
          onChange={(lockStyle) => patch({ lockStyle })}
        />
        {rule.lockStyle === "wait" ? (
          <LabeledLine label={gt`Wait`}>
            <ChipChoice
              label={gt`Wait`}
              value={rule.waitSeconds}
              choices={WAIT_CHOICES}
              format={secondsLabel}
              onChange={(waitSeconds) => patch({ waitSeconds })}
            />
          </LabeledLine>
        ) : null}
        {rule.lockStyle === "phrase" ? (
          <LabeledLine label={gt`Phrase`}>
            <DraftTextInput
              label={gt`Phrase`}
              value={rule.phrase}
              placeholder={defaults.phrase}
              onCommit={(phrase) => patch({ phrase })}
            />
          </LabeledLine>
        ) : null}
        {rule.lockStyle !== "block" ? (
          <LabeledLine label={gt`Then open for`}>
            <ChipChoice
              label={gt`Then open for`}
              value={rule.unlockMinutes}
              choices={OPEN_FOR_CHOICES}
              format={minutesLabel}
              onChange={(unlockMinutes) => patch({ unlockMinutes })}
            />
          </LabeledLine>
        ) : null}
      </Panel>

      <Panel label={gt`Block screen`}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1.5">
            <span className="text-xs text-muted-foreground">
              <T>Message</T>
            </span>
            <DraftTextInput
              label={gt`Message`}
              value={rule.message}
              placeholder={defaults.message}
              onCommit={(message) => patch({ message })}
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs text-muted-foreground">
              <T>Name (optional)</T>
            </span>
            <DraftTextInput
              label={gt`Name`}
              value={rule.name}
              placeholder={target}
              onCommit={(name) => patch({ name })}
            />
          </label>
        </div>
      </Panel>
    </SettingsSection>
  );
}

function StatusPill({
  tone,
  children,
}: {
  tone: "muted" | "open" | "blocked";
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "ms-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        tone === "muted" && "bg-muted text-muted-foreground",
        tone === "open" && "bg-success/15 text-success-foreground",
        tone === "blocked" && "bg-primary text-primary-foreground",
      )}
    >
      {children}
    </span>
  );
}

function LabeledLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span className="w-28 shrink-0 text-sm text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function DaysSummary({ days }: { days: ReadonlyArray<number> }) {
  const key = days.join("");
  if (key === "0123456") return <T>Every day</T>;
  if (key === "12345") return <T>Weekdays</T>;
  if (key === "06") return <T>Weekends</T>;
  const count = days.length;
  return <T>{<Var>{count}</Var>} days a week</T>;
}

function BigTime({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <input
        type="time"
        aria-label={label}
        value={value}
        onChange={(event) => {
          if (/^\d{2}:\d{2}$/.test(event.target.value)) onChange(event.target.value);
        }}
        className="rounded-lg border border-border/60 bg-background/40 px-2.5 py-1.5 text-xl font-semibold tabular-nums outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:ring-inset"
      />
    </label>
  );
}

/** Everything, or a set of projects: picking one clears the other. */
function TargetPicker({
  rule,
  onChange,
}: {
  rule: ScreenTimeRule;
  onChange: (fields: Partial<ScreenTimeRule>) => void;
}) {
  const gt = useGT();
  const groups = pickableProjectGroups(useSortedProjectGroups(EMPTY_ENVIRONMENT_LABELS));
  const everything = rule.scope === "app";
  const selectedKeys = new Set(everything ? [] : rule.projects.flatMap((project) => project.keys));
  const empty = !everything && rule.projects.length === 0;
  return (
    <Menu>
      <MenuTrigger render={<Button size="sm" variant={empty ? "outline" : "ghost"} />}>
        {empty ? (
          <>
            <PlusIcon />
            {gt`Choose projects`}
          </>
        ) : (
          <>
            {gt({ context: "verb, change which projects a block covers" })`Change`}
            <ChevronDownIcon className="opacity-60" />
          </>
        )}
      </MenuTrigger>
      <MenuPopup align="start" className="max-h-80">
        <MenuCheckboxItem
          checked={everything}
          closeOnClick={false}
          onCheckedChange={(next) =>
            onChange(next ? { scope: "app", projects: [] } : { scope: "projects" })
          }
        >
          {gt`Everything (the whole app)`}
        </MenuCheckboxItem>
        <MenuSeparator />
        {groups.length === 0 ? (
          <MenuItem disabled>{gt`No projects yet`}</MenuItem>
        ) : (
          groups.map((group) => {
            const keys = group.memberProjectRefs.map(scopedProjectKey);
            const checked = keys.some((key) => selectedKeys.has(key));
            return (
              <MenuCheckboxItem
                key={group.projectKey}
                checked={checked}
                closeOnClick={false}
                onCheckedChange={(next) => {
                  const others = everything
                    ? []
                    : rule.projects.filter(
                        (project) => !project.keys.some((key) => keys.includes(key)),
                      );
                  onChange({
                    scope: "projects",
                    projects: next ? [...others, { keys, label: group.displayName }] : others,
                  });
                }}
              >
                <span className="truncate">{group.displayName}</span>
              </MenuCheckboxItem>
            );
          })
        )}
      </MenuPopup>
    </Menu>
  );
}

/** Saves on blur or Enter, so typing doesn't write settings on every key. */
function DraftTextInput({
  label,
  value,
  placeholder,
  onCommit,
}: {
  label: string;
  value: string;
  placeholder: string;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <Input
      nativeInput
      size="sm"
      className="w-full"
      aria-label={label}
      value={draft ?? value}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
  );
}
