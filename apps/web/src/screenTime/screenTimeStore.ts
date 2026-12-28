import type { ScreenTimeRule } from "@t3tools/contracts/screenTime";
import { useSyncExternalStore } from "react";

import { screenTimeDayKey, type ScreenTimeRuleState } from "./screenTime.logic";

// Minutes used today and open-until times change every few seconds, so they live in
// localStorage on this device rather than in client settings.
const STORAGE_KEY = "t3code:screen-time:v1";

interface StoredState {
  readonly day: string;
  readonly rules: Readonly<Record<string, ScreenTimeRuleState>>;
}

const listeners = new Set<() => void>();
let snapshot: StoredState = read();

function read(): StoredState {
  const today = screenTimeDayKey(Date.now());
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredState;
      if (parsed && typeof parsed.rules === "object") return rollOver(parsed, today);
    }
  } catch {
    // A broken entry starts over.
  }
  return { day: today, rules: {} };
}

/** A new day clears the minutes used and keeps anything still open across midnight. */
function rollOver(state: StoredState, today: string): StoredState {
  if (state.day === today) return state;
  const rules: Record<string, ScreenTimeRuleState> = {};
  for (const [id, rule] of Object.entries(state.rules)) {
    if (rule.openUntil > Date.now()) rules[id] = { usedMs: 0, openUntil: rule.openUntil };
  }
  return { day: today, rules };
}

function write(next: StoredState) {
  snapshot = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the state still holds for this session.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

function onStorage(event: StorageEvent) {
  if (event.key !== STORAGE_KEY) return;
  snapshot = read();
  for (const listener of listeners) listener();
}

function current(): StoredState {
  const today = screenTimeDayKey(Date.now());
  return snapshot.day === today ? snapshot : rollOver(snapshot, today);
}

export function useScreenTimeStates(): Readonly<Record<string, ScreenTimeRuleState>> {
  return useSyncExternalStore(
    subscribe,
    () => {
      const state = current();
      if (state !== snapshot) snapshot = state;
      return snapshot.rules;
    },
    () => snapshot.rules,
  );
}

function updateRule(id: string, update: (rule: ScreenTimeRuleState) => ScreenTimeRuleState) {
  const state = current();
  const previous = state.rules[id] ?? { usedMs: 0, openUntil: 0 };
  write({ day: state.day, rules: { ...state.rules, [id]: update(previous) } });
}

export function openScreenTimeRule(rule: ScreenTimeRule, now = Date.now()) {
  updateRule(rule.id, (state) => ({ ...state, openUntil: now + rule.unlockMinutes * 60_000 }));
}

// Screen time settings keep their open-until time beside the blocks', under a reserved id.
export const SCREEN_TIME_SETTINGS_ID = "__settings__";
const SETTINGS_OPEN_MINUTES = 10;

export function openScreenTimeSettings(now = Date.now()) {
  updateRule(SCREEN_TIME_SETTINGS_ID, (state) => ({
    ...state,
    openUntil: now + SETTINGS_OPEN_MINUTES * 60_000,
  }));
}

export function lockScreenTimeRuleNow(ruleId: string) {
  updateRule(ruleId, (state) => ({ ...state, openUntil: 0 }));
}

export function addScreenTimeUsage(ruleIds: ReadonlyArray<string>, elapsedMs: number) {
  if (ruleIds.length === 0 || elapsedMs <= 0) return;
  const state = current();
  const rules = { ...state.rules };
  for (const id of ruleIds) {
    const previous = rules[id] ?? { usedMs: 0, openUntil: 0 };
    rules[id] = { ...previous, usedMs: previous.usedMs + elapsedMs };
  }
  write({ day: state.day, rules });
}

export function forgetScreenTimeRule(ruleId: string) {
  const state = current();
  if (!(ruleId in state.rules)) return;
  const { [ruleId]: _removed, ...rules } = state.rules;
  write({ day: state.day, rules });
}

// Chats on screen and not locked, with the window each is drawn in, so the tracker counts a
// project's time only while one of its chats is in front.
const shownChats = new Map<symbol, { readonly projectKey: string | null; readonly win: Window }>();

export function registerShownChat(projectKey: string | null, win: Window): () => void {
  const token = Symbol("screen-time-chat");
  shownChats.set(token, { projectKey, win });
  return () => shownChats.delete(token);
}

export function isWindowInFront(win: Window): boolean {
  try {
    return win.document.visibilityState === "visible" && win.document.hasFocus();
  } catch {
    return false;
  }
}

/** Projects whose chats are on screen in a window that has focus. */
export function projectsInFront(): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const { projectKey, win } of shownChats.values()) {
    if (projectKey !== null && isWindowInFront(win)) keys.add(projectKey);
  }
  return keys;
}

export function anyAppWindowInFront(): boolean {
  if (isWindowInFront(window)) return true;
  for (const { win } of shownChats.values()) if (isWindowInFront(win)) return true;
  return false;
}

// What's blocked right now, worked out once at the app root and read by every sidebar row.
interface BlockedSnapshot {
  readonly everything: boolean;
  readonly projectKeys: ReadonlySet<string>;
}
let blocked: BlockedSnapshot = { everything: false, projectKeys: new Set() };
const blockedListeners = new Set<() => void>();

export function publishScreenTimeBlocked(next: BlockedSnapshot) {
  const same =
    next.everything === blocked.everything &&
    next.projectKeys.size === blocked.projectKeys.size &&
    [...next.projectKeys].every((key) => blocked.projectKeys.has(key));
  if (same) return;
  blocked = next;
  for (const listener of blockedListeners) listener();
}

function subscribeBlocked(listener: () => void) {
  blockedListeners.add(listener);
  return () => blockedListeners.delete(listener);
}

export function useScreenTimeProjectBlocked(projectKey: string): boolean {
  return useSyncExternalStore(
    subscribeBlocked,
    () => blocked.everything || blocked.projectKeys.has(projectKey),
    () => false,
  );
}
