import type { ScreenTimeRule } from "@t3tools/contracts/screenTime";
import { Link } from "@tanstack/react-router";
import { LockIcon, TimerIcon } from "lucide-react";
import { T, useGT, Var } from "gt-react";
import { useEffect, useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useClientSettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import { formatTimeOfDay } from "../timestampFormat";
import {
  lockedHoursEnd,
  phraseMatches,
  screenTimeRuleLabel,
  type ScreenTimeLock,
} from "./screenTime.logic";
import { useScreenTimeNow } from "./useScreenTimeNow";
import { DayTimeline, ProgressRing } from "./ScreenTimeVisuals";
import { isWindowInFront, openScreenTimeRule, useScreenTimeStates } from "./screenTimeStore";

export function useDefaultScreenTimeCopy() {
  const gt = useGT();
  return {
    message: gt`Are you sure you want to be doing this now?`,
    phrase: gt`I choose to spend my time on this`,
  };
}

function durationLabel(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export function ScreenTimeLockScreen({
  lock,
  ownerWindow,
  fullWindow = false,
}: {
  lock: ScreenTimeLock;
  ownerWindow: Window;
  /** Covers the whole app window rather than one chat. */
  fullWindow?: boolean;
}) {
  const { rule } = lock;
  const defaults = useDefaultScreenTimeCopy();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const states = useScreenTimeStates();
  const now = useScreenTimeNow(true);
  const message = rule.message.trim() || defaults.message;
  const name = screenTimeRuleLabel(rule, "T3 Code");
  const { when } = rule;
  const nowDate = new Date(now);
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
  const hourLabel = (hour: number) =>
    formatTimeOfDay(`${hour}:00`, timestampFormat).replace(/:00(?=\D|$)/, "");

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 items-center justify-center bg-background p-6 text-foreground",
        fullWindow && "fixed inset-0 z-[100] [-webkit-app-region:drag]",
      )}
      role="dialog"
      aria-modal={fullWindow ? true : undefined}
      aria-labelledby="screen-time-message"
    >
      <div className="flex w-full max-w-md flex-col items-center gap-6 text-center [-webkit-app-region:no-drag]">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">
          <LockIcon className="size-3" />
          {name}
        </span>

        {when.kind === "hours" ? (
          <div className="w-full space-y-4">
            <div>
              <div className="text-sm text-muted-foreground">
                <T>Blocked until</T>
              </div>
              <div className="text-4xl font-semibold tabular-nums">
                {formatTimeOfDay(when.end, timestampFormat)}
              </div>
              <div className="mt-1 text-sm text-muted-foreground tabular-nums">
                <T>
                  <Var>{durationLabel(lockedHoursEnd(when, now) - now)}</Var> left
                </T>
              </div>
            </div>
            <DayTimeline
              start={when.start}
              end={when.end}
              nowMinutes={nowMinutes}
              active
              hourLabel={hourLabel}
            />
          </div>
        ) : (
          <ProgressRing progress={1} tone="destructive">
            <div>
              <div className="text-2xl font-semibold tabular-nums">
                {durationLabel(Math.max(states[rule.id]?.usedMs ?? 0, when.minutes * 60_000))}
              </div>
              <div className="text-xs text-muted-foreground">
                <T>used today</T>
              </div>
            </div>
          </ProgressRing>
        )}

        <h1 id="screen-time-message" className="text-xl font-semibold text-balance">
          {message}
        </h1>

        {rule.lockStyle === "wait" ? (
          <WaitToOpen
            key={rule.id}
            waitSeconds={rule.waitSeconds}
            openForMinutes={rule.unlockMinutes}
            ownerWindow={ownerWindow}
            onOpen={(at) => openScreenTimeRule(rule, at)}
          />
        ) : rule.lockStyle === "phrase" ? (
          <TypeToOpen key={rule.id} rule={rule} phrase={rule.phrase.trim() || defaults.phrase} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {when.kind === "hours" ? (
              <T>There's no way to open it before then.</T>
            ) : (
              <T>It opens again tomorrow.</T>
            )}
          </p>
        )}
        {fullWindow ? (
          <Link
            to="/settings/screen-time"
            className="text-xs text-muted-foreground/70 underline-offset-2 hover:underline"
          >
            <T>Screen time settings</T>
          </Link>
        ) : null}
      </div>
    </div>
  );
}

function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A wait that only runs while this window is in front; leaving it starts the wait over. */
export function WaitToOpen({
  waitSeconds,
  openForMinutes,
  ownerWindow,
  onOpen,
}: {
  waitSeconds: number;
  openForMinutes: number;
  ownerWindow: Window;
  onOpen: (at: number) => void;
}) {
  const gt = useGT();
  const totalMs = waitSeconds * 1000;
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [restarted, setRestarted] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ticks the wait once a second and cancels it when the window loses focus or is hidden
  useEffect(() => {
    if (endsAt === null) return;
    const cancel = () => {
      setEndsAt(null);
      setRestarted(true);
    };
    const tick = () => {
      if (!isWindowInFront(ownerWindow)) return cancel();
      const current = Date.now();
      if (current >= endsAt) {
        onOpen(current);
        return;
      }
      setNow(current);
    };
    const interval = ownerWindow.setInterval(tick, 1000);
    ownerWindow.addEventListener("blur", cancel);
    ownerWindow.document.addEventListener("visibilitychange", cancel);
    return () => {
      ownerWindow.clearInterval(interval);
      ownerWindow.removeEventListener("blur", cancel);
      ownerWindow.document.removeEventListener("visibilitychange", cancel);
    };
  }, [endsAt, ownerWindow, onOpen]);

  const waitLabel = formatCountdown(totalMs);
  const openFor = openForMinutes;

  if (endsAt === null) {
    return (
      <div className="flex flex-col items-center gap-2">
        <Button
          size="lg"
          onClick={() => {
            const start = Date.now();
            setRestarted(false);
            setNow(start);
            setEndsAt(start + totalMs);
          }}
        >
          <TimerIcon />
          {gt`Wait ${{ waitLabel }} to open for ${{ openFor }} min`}
        </Button>
        <p
          className={cn("text-xs", restarted ? "text-warning-foreground" : "text-muted-foreground")}
        >
          {restarted ? (
            <T>You left the window, so the wait started over.</T>
          ) : (
            <T>Keep this window in front while you wait.</T>
          )}
        </p>
      </div>
    );
  }

  const remaining = endsAt - now;
  return (
    <div className="flex flex-col items-center gap-3">
      <ProgressRing progress={1 - remaining / totalMs} size={112}>
        <div className="font-mono text-2xl font-semibold tabular-nums">
          {formatCountdown(remaining)}
        </div>
      </ProgressRing>
      <p className="text-xs text-muted-foreground">
        <T>Stay here. Leaving the window starts the wait over.</T>
      </p>
      <Button variant="ghost" size="sm" onClick={() => setEndsAt(null)}>
        <T>Never mind</T>
      </Button>
    </div>
  );
}

function TypeToOpen({ rule, phrase }: { rule: ScreenTimeRule; phrase: string }) {
  const gt = useGT();
  const [typed, setTyped] = useState("");
  const matches = phraseMatches(typed, phrase);
  const openFor = rule.unlockMinutes;
  return (
    <form
      className="flex w-full flex-col items-center gap-3 rounded-xl border border-border/60 bg-card/40 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (matches) openScreenTimeRule(rule);
      }}
    >
      <p className="text-sm text-muted-foreground">
        <T>Type this to open it:</T>
      </p>
      <p className="text-base font-medium select-none">“{phrase}”</p>
      <Input
        nativeInput
        className="w-full"
        aria-label={gt`Phrase to open`}
        value={typed}
        autoComplete="off"
        spellCheck={false}
        onPaste={(event) => event.preventDefault()}
        onDrop={(event) => event.preventDefault()}
        onChange={(event) => setTyped(event.target.value)}
      />
      <Button type="submit" disabled={!matches} className="w-full">
        {gt`Open for ${{ openFor }} min`}
      </Button>
    </form>
  );
}
