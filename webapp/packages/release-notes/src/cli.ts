// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
//   bun src/cli.ts check [directory]
//       checks every release notes file
//   bun src/cli.ts sparkle <version> [output file] [--build <number>]
//       writes what Sparkle's update dialog shows; with --build, refuses notes
//       written for another build
//   bun src/cli.ts release <tag> [--feed <appcast URL>]
//       prints the release a tag names as key=value lines (the release
//       workflow's $GITHUB_OUTPUT); refuses a malformed tag, missing or already
//       published notes and, with --feed, a build that is not newer than the
//       live appcast's
//   bun src/cli.ts publish <version> [--date <YYYY-MM-DD>]
//       lists a verified release on the website: removes published: false from
//       its notes and dates them (default today, UTC)
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { findReleaseNotes, readAllReleaseNotes, releaseNotesDirectory, ReleaseNotesError } from "./files.ts";
import { latestFeedBuild, markPublished, ReleaseError, releaseIdentity, releaseProblems } from "./release.ts";
import { sparkleMarkdown } from "./render.ts";

const usage = "Usage: cli.ts check [directory] | sparkle <version> [output file] [--build <number>]"
  + " | release <tag> [--feed <url>] | publish <version> [--date <YYYY-MM-DD>]";
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { build: { type: "string" }, feed: { type: "string" }, date: { type: "string" } },
});
const [command, ...args] = positionals;
try {
  if (command === "check" && args.length <= 1) {
    const releases = readAllReleaseNotes(args[0]);
    console.info(`${releases.length} release notes files are valid.`);
  } else if (command === "sparkle" && args[0] && args.length <= 2) {
    const release = findReleaseNotes(args[0]);
    if (values.build !== undefined && String(release.build) !== values.build) {
      throw new ReleaseNotesError([`${release.version}.md is for build ${release.build}, but the app is build ${values.build}`]);
    }
    const markdown = sparkleMarkdown(release);
    if (args[1]) writeFileSync(args[1], markdown);
    else process.stdout.write(markdown);
  } else if (command === "release" && args.length === 1) {
    const identity = releaseIdentity(args[0]!);
    const release = findReleaseNotes(identity.version);
    let latestBuild: number | undefined;
    if (values.feed) {
      const response = await fetch(values.feed, { headers: { "cache-control": "no-cache" } });
      if (!response.ok) throw new ReleaseError(`${values.feed} answered ${response.status}`);
      latestBuild = latestFeedBuild(await response.text());
    }
    const problems = releaseProblems(identity, release, latestBuild);
    if (problems.length) throw new ReleaseNotesError(problems);
    const output = {
      version: identity.version, marketing_version: identity.marketingVersion, slug: identity.slug,
      channel: identity.channel, build: release.build, latest_build: latestBuild ?? "",
    };
    process.stdout.write(Object.entries(output).map(([key, value]) => `${key}=${value}\n`).join(""));
  } else if (command === "publish" && args.length === 1) {
    const release = findReleaseNotes(args[0]!);
    const path = join(releaseNotesDirectory, `${release.version}.md`);
    const date = values.date ?? new Date().toISOString().slice(0, 10);
    writeFileSync(path, markPublished(readFileSync(path, "utf8"), date));
    // The catalogue must stay valid, builds dated in order.
    readAllReleaseNotes();
    console.info(`${release.version} is listed on the website, dated ${date}.`);
  } else {
    console.error(usage);
    process.exit(2);
  }
} catch (error) {
  if (!(error instanceof ReleaseNotesError || error instanceof ReleaseError)) throw error;
  console.error(error.message);
  process.exit(1);
}
