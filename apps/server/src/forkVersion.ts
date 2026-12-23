// Personal build: the version this server runs as, apart from forkBuild.ts so `t3 --version`
// loads little. release-mine.yml checks it.
import { forkRuntimeVersion } from "@t3tools/shared/cliRelease";

// A static JSON import: rolldown drops the manifest's named exports from the shared chunk when
// binMain reads `.default` off a dynamic `import("../package.json")`, breaking the whole bundle.
import packageJson from "../package.json" with { type: "json" };

declare const __T3CODE_FORK_VERSION__: string | undefined;

/**
 * `0.1.10+1003` for a server built for fork release 0.1.1003, and upstream's version for any
 * other build. Runtimes are installed, launched and compared by it; clients still see upstream's.
 */
export const RUNTIME_VERSION =
  forkRuntimeVersion(
    packageJson.version,
    typeof __T3CODE_FORK_VERSION__ === "string" ? __T3CODE_FORK_VERSION__ : undefined,
  ) ?? packageJson.version;
