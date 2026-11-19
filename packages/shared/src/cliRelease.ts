import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { compareSemverVersions } from "./semver.ts";

// Fork: releases, the release index and CLI archive downloads come from the fork, not official T3.
const CLI_RELEASE_REPOSITORY = "davidyosefdayan/t3code-mine";
export const CLI_RELEASES_PAGE_URL = `https://github.com/${CLI_RELEASE_REPOSITORY}/releases`;
export const CLI_RELEASE_CHECKSUMS_FILE = "SHA256SUMS";
export const CLI_RELEASE_BASE_URL_ENV = "T3CODE_RELEASE_BASE_URL";

// Keep archive keys aligned with the Linux matrix, Windows ARM64 build, and cli_archive rows in release.yml,
// and with the SSH runner's host check in packages/ssh/src/tunnel.ts.
// Node single-executables do not support darwin-x64 and segfault at startup.
const CLI_ARCHIVE_PLATFORM_KEYS = [
  "darwin-arm64",
  "linux-arm64",
  "linux-x64",
  "win32-arm64",
  "win32-x64",
] as const;
export type CliArchivePlatformKey = (typeof CLI_ARCHIVE_PLATFORM_KEYS)[number];

export function cliArchivePlatformKey(
  platform: NodeJS.Platform,
  arch: string,
): CliArchivePlatformKey | undefined {
  const key = `${platform}-${arch}`;
  return CLI_ARCHIVE_PLATFORM_KEYS.find((candidate) => candidate === key);
}

/** Use System32 bsdtar on Windows; Git-for-Windows GNU tar cannot open zip archives. */
export function cliArchiveTarCommand(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): string {
  if (platform !== "win32") return "tar";
  const systemRoot = env["SystemRoot"] ?? env["windir"] ?? "C:\\Windows";
  return `${systemRoot}\\System32\\tar.exe`;
}

export function cliArchiveFileName(version: string, platformKey: CliArchivePlatformKey): string {
  return `t3-${version}-${platformKey}.${platformKey.startsWith("win32") ? "zip" : "tar.gz"}`;
}

const CLI_RELEASE_DEFAULT_BASE_URL = `https://github.com/${CLI_RELEASE_REPOSITORY}/releases/download`;

export function cliReleaseDownloadBaseUrl(
  version: string,
  baseUrl: string | undefined = CLI_RELEASE_DEFAULT_BASE_URL,
): string {
  return `${(baseUrl?.trim() || CLI_RELEASE_DEFAULT_BASE_URL).replace(/\/+$/, "")}/v${version}`;
}

/** `segments` added to `baseUrl`'s path, keeping its query, such as a signed mirror URL's token. */
export function releaseAssetUrl(baseUrl: string, ...segments: ReadonlyArray<string>): string {
  const url = new URL(baseUrl);
  url.pathname = [url.pathname.replace(/\/+$/, ""), ...segments.map(encodeURIComponent)].join("/");
  return url.toString();
}

/** A file of release `version`, from `baseUrl` laid out as GitHub's release downloads. */
export function cliReleaseAssetUrl(
  version: string,
  fileName: string,
  baseUrl: string | undefined = CLI_RELEASE_DEFAULT_BASE_URL,
): string {
  return releaseAssetUrl(baseUrl?.trim() || CLI_RELEASE_DEFAULT_BASE_URL, `v${version}`, fileName);
}

export function parseChecksums(text: string): ReadonlyMap<string, string> {
  const checksums = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(\S.*)$/.exec(line.trim());
    if (match?.[1] !== undefined && match[2] !== undefined) {
      checksums.set(match[2], match[1].toLowerCase());
    }
  }
  return checksums;
}

export type CliReleaseChannel = "stable" | "nightly" | "preview";
export const CLI_RELEASE_CHANNELS: ReadonlyArray<CliReleaseChannel> = [
  "stable",
  "nightly",
  "preview",
];

export function cliReleaseChannelOf(version: string): CliReleaseChannel {
  const channel = /^[^-+]+-(nightly|preview)\.\d{8}\.\d+$/.exec(version)?.[1];
  return channel === "nightly" || channel === "preview" ? channel : "stable";
}

/** Whether updating between these versions crosses Stable and Nightly. Preview builds cross nothing.
 * Hosts refuse a crossing outside a track switch, which checks the database first. */
export function crossesReleaseTrack(fromVersion: string, toVersion: string): boolean {
  const from = cliReleaseChannelOf(fromVersion);
  const to = cliReleaseChannelOf(toVersion);
  return from !== to && from !== "preview" && to !== "preview";
}

/** The desktop update track a build belongs to. Preview builds have no feed and read as Stable. */
export function desktopUpdateChannelOf(version: string): "latest" | "nightly" {
  return cliReleaseChannelOf(version) === "nightly" ? "nightly" : "latest";
}

export function desktopDownloadPage(channel: "latest" | "nightly"): string {
  return channel === "nightly"
    ? "https://t3.codes/download?channel=nightly"
    : "https://t3.codes/download";
}

/**
 * The update feed file a desktop app on this platform reads, which an update mirror publishes at
 * its root beside the release's CLI archives.
 */
export function updateFeedFileName(
  channel: "latest" | "nightly",
  platform: NodeJS.Platform,
  arch: string,
): string {
  if (platform === "darwin") return `${channel}-mac.yml`;
  if (platform === "linux")
    return arch === "arm64" ? `${channel}-linux-arm64.yml` : `${channel}-linux.yml`;
  return `${channel}.yml`;
}

/** Whether a track switch may install `found` after its database check cleared `checked`: any build
 * on the switch's track at least as new, since later releases only add migrations. */
export function acceptsTrackSwitchRelease(
  found: string,
  channel: "latest" | "nightly",
  checked: string,
): boolean {
  return (
    cliReleaseChannelOf(found) === (channel === "nightly" ? "nightly" : "stable") &&
    compareSemverVersions(found, checked) >= 0
  );
}

/** Page until the channel matches; nightlies can push preview/stable releases past the first page. */
export function cliReleaseIndexPageUrl(page: number, pageSize = 100): string {
  return `https://api.github.com/repos/${CLI_RELEASE_REPOSITORY}/releases?per_page=${pageSize}&page=${page}`;
}

/** Draft assets are not publicly downloadable; include them only when authenticated. */
export function newestCliReleaseVersion(
  releases: ReadonlyArray<{
    readonly tag_name: string;
    readonly draft?: boolean | undefined;
  }>,
  channel: CliReleaseChannel,
  options?: { readonly includeDrafts?: boolean },
): string | undefined {
  for (const release of releases) {
    if (release.draft && options?.includeDrafts !== true) continue;
    const version = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(release.tag_name)?.[1];
    if (version === undefined) continue;
    if (cliReleaseChannelOf(version) === channel) return forkReleaseUpstreamVersion(version);
  }
  return undefined;
}

/** Fork: a fork release tag (0.1.1001, patch times 100 plus the fork release) as the upstream
 * version its `t3` reports and its CLI archives are named and also tagged with (0.1.10). */
function forkReleaseUpstreamVersion(version: string): string {
  const match = /^(\d+\.\d+\.)(\d+)$/.exec(version);
  if (match?.[1] === undefined || match[2] === undefined || Number(match[2]) < 100) return version;
  return `${match[1]}${Math.floor(Number(match[2]) / 100)}`;
}

/**
 * Personal build: a server built for fork release 0.1.1003 of upstream 0.1.10 runs as `0.1.10+1003`.
 * That names its pinned runtime folder and is what the fork's updater compares; upstream's
 * version stays what clients see. Undefined when `forkVersion` is not a fork release of `upstream`.
 */
export function forkRuntimeVersion(
  upstream: string,
  forkVersion: string | undefined,
): string | undefined {
  const match = /^\d+\.\d+\.([1-9]\d*)$/.exec(forkVersion?.trim() ?? "");
  const patch = Number(match?.[1]);
  if (match === null || patch < 100 || patch % 100 === 0) return undefined;
  return forkReleaseUpstreamVersion(match[0]) === upstream ? `${upstream}+${patch}` : undefined;
}

/** Personal build: the fork release number in a runtime version (1003 in `0.1.10+1003`). */
export function forkBuildOf(version: string): number | undefined {
  const build = /^\d+\.\d+\.\d+\+([1-9]\d*)$/.exec(version)?.[1];
  return build === undefined ? undefined : Number(build);
}

/**
 * Personal build: where a version's `t3` archive is published. A fork build (`0.1.10+1003`) is in
 * its own release (v0.1.1003), whose archives carry the upstream version they report.
 */
export function cliReleaseArchiveLocation(version: string): {
  readonly releaseVersion: string;
  readonly archiveVersion: string;
} {
  const build = forkBuildOf(version);
  if (build === undefined) return { releaseVersion: version, archiveVersion: version };
  const archiveVersion = version.slice(0, version.indexOf("+"));
  return { releaseVersion: archiveVersion.replace(/\d+$/, String(build)), archiveVersion };
}

/** Personal build: the newest fork release in a release index page, as a runtime version. */
export function newestForkBuildVersion(
  releases: ReadonlyArray<{ readonly tag_name: string; readonly draft?: boolean | undefined }>,
): string | undefined {
  let newest: string | undefined;
  for (const release of releases) {
    if (release.draft) continue;
    const tag = /^v(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1];
    if (tag === undefined || (newest !== undefined && compareSemverVersions(tag, newest) <= 0)) {
      continue;
    }
    if (forkRuntimeVersion(forkReleaseUpstreamVersion(tag), tag) !== undefined) newest = tag;
  }
  return newest === undefined
    ? undefined
    : forkRuntimeVersion(forkReleaseUpstreamVersion(newest), newest);
}

const NpmReleaseMigrationManifest = Schema.Struct({
  t3code: Schema.Struct({ databaseMigration: Schema.Int }),
});
const decodeNpmReleaseMigrationManifest = Schema.decodeUnknownOption(NpmReleaseMigrationManifest);

/** Highest database migration a release's server knows, from its npm `t3` manifest. */
export function npmReleaseDatabaseMigration(manifest: unknown): number | undefined {
  return Option.getOrUndefined(decodeNpmReleaseMigrationManifest(manifest))?.t3code
    .databaseMigration;
}
