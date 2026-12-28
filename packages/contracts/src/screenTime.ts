import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

// Personal build: screen time limits. Saved with this device's client settings, so official
// apps never see them.

export const ScreenTimeLockStyle = Schema.Literals(["block", "wait", "phrase"]);
export type ScreenTimeLockStyle = typeof ScreenTimeLockStyle.Type;

const ClockTime = Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/));

export const ScreenTimeLockedHours = Schema.Struct({ start: ClockTime, end: ClockTime });
export type ScreenTimeLockedHours = typeof ScreenTimeLockedHours.Type;

export const ScreenTimeProject = Schema.Struct({
  /** `scopedProjectKey` of every copy of the project when it was picked. */
  keys: Schema.Array(Schema.String),
  label: Schema.String,
});
export type ScreenTimeProject = typeof ScreenTimeProject.Type;

export const MAX_SCREEN_TIME_WAIT_SECONDS = 3600;
export const MAX_SCREEN_TIME_MINUTES = 24 * 60;

const Minutes = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: MAX_SCREEN_TIME_MINUTES }),
);

export const ScreenTimeWhen = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("daily-limit"), minutes: Minutes }),
  Schema.Struct({ kind: Schema.Literal("hours"), start: ClockTime, end: ClockTime }),
]);
export type ScreenTimeWhen = typeof ScreenTimeWhen.Type;

export const ScreenTimeRule = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /** "app" blocks everything; "projects" blocks chats in the listed projects. */
  scope: Schema.Literals(["app", "projects"]),
  projects: Schema.Array(ScreenTimeProject).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  /** Days of the week it applies, 0 = Sunday. Set hours belong to the day they start on. */
  days: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))).pipe(
    Schema.withDecodingDefault(Effect.succeed([0, 1, 2, 3, 4, 5, 6])),
  ),
  /** One condition per block: a daily time limit, or hours of the day. */
  when: ScreenTimeWhen.pipe(
    Schema.withDecodingDefault(Effect.succeed({ kind: "daily-limit" as const, minutes: 15 })),
  ),
  lockStyle: ScreenTimeLockStyle.pipe(Schema.withDecodingDefault(Effect.succeed("wait" as const))),
  waitSeconds: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: MAX_SCREEN_TIME_WAIT_SECONDS }),
  ).pipe(Schema.withDecodingDefault(Effect.succeed(30))),
  /** How long it stays open after you get past the lock. */
  unlockMinutes: Minutes.pipe(Schema.withDecodingDefault(Effect.succeed(15))),
  /** Shown on the lock screen; empty shows the default question. */
  message: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /** What to type to get in when the lock style is "phrase"; empty uses the default. */
  phrase: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
});
export type ScreenTimeRule = typeof ScreenTimeRule.Type;

export const ScreenTimeRules = Schema.Array(ScreenTimeRule);

/** How long to wait before Screen time settings open while a block is on; 0 is no wait. */
export const ScreenTimeSettingsWaitSeconds = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: MAX_SCREEN_TIME_WAIT_SECONDS }),
);
