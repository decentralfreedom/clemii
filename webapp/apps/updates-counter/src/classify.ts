// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

/** What a counted request was: an update check or a delivered file. */
export type Kind = "appcast_check" | "zip" | "delta" | "dmg";

export const KINDS: readonly Kind[] = ["appcast_check", "zip", "delta", "dmg"];

/** The value stored when a version cannot be read from a fixed pattern. */
export const OTHER = "other";

export interface Countable {
  kind: Kind;
  version: string;
}

// Sparkle sends "<CFBundleDisplayName>/<CFBundleShortVersionString> Sparkle/<version>"
// (SPUUserAgent+Private.m), so every alpha so far says "clemii/0.1.0"; builds
// released before the rename say "hush". From alpha 16 the app names its release
// and build: "clemii/0.1.0-alpha.16 (24) Sparkle/2.9.0". The release is kept;
// the build number is only validated.
const SPARKLE_AGENT =
  /^(clemii|hush)\/(\d{1,4}(?:\.\d{1,4}){0,3}(?:-[a-z]{1,10}\.\d{1,4})?)(?: \(\d{1,6}\))? Sparkle\/\d{1,4}(?:\.\d{1,4}){0,3}(?:-[0-9A-Za-z.]{1,24})?$/;

// Release files are named "<app>-<version>[-<slug>]-build.<build>.<ext>"
// (publish-update-r2.sh, package-update.sh).
const RELEASE_FILE =
  /^(clemii|hush)-(\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[a-z]{1,10}\.\d{1,4})?-build\.\d{1,6})\.(zip|dmg)$/;

// Sparkle names delta updates "<app><new build>-<old build>.delta".
const DELTA_FILE = /^(clemii|hush)(\d{1,6})-(\d{1,6})\.delta$/;

const CHANNEL = /^[a-z]{1,16}$/;

/**
 * Reads the app version from a Sparkle User-Agent. Anything that does not match
 * the fixed pattern is "other": the raw string is never returned or stored.
 */
export function versionFromAgent(userAgent: string | null): string {
  const match = SPARKLE_AGENT.exec(userAgent ?? "");
  if (!match) return OTHER;
  const [, app, version] = match;
  return app === "clemii" ? version! : `hush-${version}`;
}

function versionFromFile(file: string, ext: "zip" | "dmg"): string {
  const match = RELEASE_FILE.exec(file);
  if (!match || match[3] !== ext) return OTHER;
  const [, app, version] = match;
  return app === "clemii" ? version! : `hush-${version}`;
}

/** The build pair of a delta update, "<new>-<old>", for example "23-22". */
function versionFromDelta(file: string): string {
  const match = DELTA_FILE.exec(file);
  if (!match) return OTHER;
  const [, app, to, from] = match;
  return app === "clemii" ? `${to}-${from}` : `hush-${to}-${from}`;
}

/**
 * Decides whether a request is one we count, and as what. Only the path and the
 * User-Agent are read; the result holds no part of either beyond a validated
 * version string.
 */
export function classify(pathname: string, userAgent: string | null): Countable | null {
  const parts = pathname.split("/");
  if (parts.length !== 3 || parts[0] !== "") return null;
  const [, folder, file] = parts as [string, string, string];

  if (folder === "downloads") {
    if (!file.endsWith(".dmg")) return null;
    if (file === "hush-latest.dmg") return { kind: "dmg", version: "latest" };
    return { kind: "dmg", version: versionFromFile(file, "dmg") };
  }
  if (!CHANNEL.test(folder)) return null;
  if (file === "appcast.xml") return { kind: "appcast_check", version: versionFromAgent(userAgent) };
  if (file.endsWith(".zip")) return { kind: "zip", version: versionFromFile(file, "zip") };
  if (file.endsWith(".delta")) return { kind: "delta", version: versionFromDelta(file) };
  return null;
}

/**
 * Counts only requests that delivered the file (or confirmed an unchanged feed):
 * GET with 200, 206 or 304, and for a range request only the range that starts
 * the file, so a resumed or chunked download counts once.
 */
export function isDelivery(method: string, status: number, range: string | null): boolean {
  if (method !== "GET") return false;
  if (status !== 200 && status !== 206 && status !== 304) return false;
  if (range !== null && !/^bytes=0-/.test(range.trim())) return false;
  return true;
}

/** The UTC day of an instant, "YYYY-MM-DD". */
export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** The instant a UTC day ends (the next day's midnight), in milliseconds. */
export function dayEnd(day: string): number {
  return Date.parse(`${day}T00:00:00.000Z`) + 86_400_000;
}
