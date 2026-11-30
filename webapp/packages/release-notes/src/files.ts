// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Reads the release notes folder. Node and Bun only (Playwright imports it under Node).
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogProblems, parseReleaseNotes, type ReleaseNotes } from "./release-notes.ts";

/** macos/release-notes in this repository. */
export const releaseNotesDirectory = fileURLToPath(new URL("../../../../macos/release-notes", import.meta.url));

export class ReleaseNotesError extends Error {
  constructor(readonly problems: string[]) {
    super(`Release notes need fixing:\n${problems.map((problem) => `  ${problem}`).join("\n")}`);
  }
}

/** One release notes file, checked on its own. Throws ReleaseNotesError with every problem. */
export function readReleaseNotes(path: string): ReleaseNotes {
  const name = basename(path);
  const { release, problems } = parseReleaseNotes(readFileSync(path, "utf8"), name);
  if (!release) throw new ReleaseNotesError(problems.map((problem) => `${name}: ${problem}`));
  return release;
}

/** Every release, newest build first. Throws ReleaseNotesError listing every problem in every file. */
export function readAllReleaseNotes(directory = releaseNotesDirectory): ReleaseNotes[] {
  const problems: string[] = [];
  const releases: ReleaseNotes[] = [];
  for (const name of readdirSync(directory).sort()) {
    if (name === "README.md" || name.startsWith(".")) continue;
    if (!name.endsWith(".md")) {
      problems.push(`${name}: only <version>.md files belong here`);
      continue;
    }
    const { release, problems: found } = parseReleaseNotes(readFileSync(join(directory, name), "utf8"), name);
    if (release) releases.push(release);
    problems.push(...found.map((problem) => `${name}: ${problem}`));
  }
  problems.push(...catalogProblems(releases));
  if (problems.length) throw new ReleaseNotesError(problems);
  return releases.sort((a, b) => b.build - a.build);
}

/** The release for `version` (0.1.0-alpha.11 or v0.1.0-alpha.11). */
export function findReleaseNotes(version: string, directory = releaseNotesDirectory) {
  const wanted = version.replace(/^v/, "");
  const release = readAllReleaseNotes(directory).find((candidate) => candidate.version === wanted);
  if (!release) throw new ReleaseNotesError([`no release notes for ${wanted}: add ${join(directory, `${wanted}.md`)}`]);
  return release;
}
