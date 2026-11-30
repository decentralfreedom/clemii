// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
//   bun src/cli.ts check [directory]
//       checks every release notes file
//   bun src/cli.ts sparkle <version> [output file] [--build <number>]
//       writes what Sparkle's update dialog shows; with --build, refuses notes
//       written for another build
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { findReleaseNotes, readAllReleaseNotes, ReleaseNotesError } from "./files.ts";
import { sparkleMarkdown } from "./render.ts";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { build: { type: "string" } } });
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
  } else {
    console.error("Usage: cli.ts check [directory] | cli.ts sparkle <version> [output file] [--build <number>]");
    process.exit(2);
  }
} catch (error) {
  if (!(error instanceof ReleaseNotesError)) throw error;
  console.error(error.message);
  process.exit(1);
}
