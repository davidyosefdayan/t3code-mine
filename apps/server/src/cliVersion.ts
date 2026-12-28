import { RUNTIME_VERSION } from "./forkVersion.ts";

/** Prints what Effect's `Command.run` prints for `--version`, without loading Effect's CLI. */
export function printCliVersion(): void {
  const { NO_COLOR, FORCE_COLOR, TERM } = process.env;
  const color =
    TERM !== "dumb" &&
    !NO_COLOR &&
    ((!!FORCE_COLOR && FORCE_COLOR !== "0" && FORCE_COLOR.toLowerCase() !== "false") ||
      process.stdout.isTTY === true);
  const version = RUNTIME_VERSION;
  process.stdout.write(
    color ? `\x1b[1mt3\x1b[0m \x1b[2mv\x1b[0m\x1b[1m${version}\x1b[0m\n` : `t3 v${version}\n`,
  );
}
