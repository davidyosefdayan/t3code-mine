// Personal build: the fork release this server was built for. release-mine.yml passes it as
// T3CODE_FORK_VERSION, and the server bundle embeds it (vite.config.ts).
import * as Ref from "effect/Ref";

import packageJson from "../package.json" with { type: "json" };
import { RUNTIME_VERSION } from "./forkVersion.ts";

export { RUNTIME_VERSION };

/** The server manifest as the code that names, launches and compares runtimes reads it. */
export const runtimePackageJson = { ...packageJson, version: RUNTIME_VERSION };

/** A newer fork build this server's updater found and staged; its descriptor offers it to clients. */
export const forkBuildUpdate = Ref.makeUnsafe<string | undefined>(undefined);
