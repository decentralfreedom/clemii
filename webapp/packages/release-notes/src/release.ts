// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A release's identity from its tag, for the release workflow
// (.github/workflows/release-macos.yml): the tag names the version, its notes
// file names the build. The app's project file keeps development placeholders;
// the workflow passes these values to xcodebuild. Free of file system and
// network access, like the parser.
import type { ReleaseNotes } from "./release-notes.ts";

/** What xcodebuild needs, derived from a tag such as v0.1.0-alpha.15. */
export type ReleaseIdentity = {
  tag: string;
  /** 0.1.0-alpha.15: the notes file's name and the website's slug. */
  version: string;
  /** 0.1.0: MARKETING_VERSION, CFBundleShortVersionString. */
  marketingVersion: string;
  /** alpha.15, or empty for a stable release: CLEMII_RELEASE_SLUG. */
  slug: string;
  /** "Alpha 15", or empty for a stable release: CLEMII_RELEASE_CHANNEL, shown in About. */
  channel: string;
};

export class ReleaseError extends Error {}

const stageNames: Record<string, string> = { alpha: "Alpha", beta: "Beta", rc: "RC" };
const tagPattern =/^v((0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*))(?:-((alpha|beta|rc)\.([1-9]\d*)))?$/;

/** The identity a tag names. Throws ReleaseError for anything but vMAJOR.MINOR.PATCH[-alpha.N|-beta.N|-rc.N]. */
export function releaseIdentity(tag: string): ReleaseIdentity {
  const match = tagPattern.exec(tag);
  if (!match) throw new ReleaseError(`${tag} is not a release tag: use vMAJOR.MINOR.PATCH, optionally -alpha.N, -beta.N or -rc.N`);
  const [, marketingVersion, , , , slug = "", stage, number] = match;
  const channel = stage ? `${stageNames[stage]} ${number}` : "";
  return { tag, version: tag.slice(1), marketingVersion: marketingVersion!, slug, channel };
}

/** The newest build in a Sparkle appcast (its first item), or undefined for an empty feed. */
export function latestFeedBuild(appcast: string): number | undefined {
  const match = /<item>[\s\S]*?<sparkle:version>\s*([^<\s]*)\s*<\/sparkle:version>/.exec(appcast);
  if (!match) return undefined;
  if (!/^\d+$/.test(match[1]!)) throw new ReleaseError(`The live appcast's latest build is not a number: ${match[1]}`);
  return Number(match[1]);
}

/** Why these notes cannot be released now, if anything. */
export function releaseProblems(identity: ReleaseIdentity, release: ReleaseNotes, latestBuild: number | undefined) {
  const problems: string[] = [];
  if (release.version !== identity.version) problems.push(`${identity.tag} needs notes for ${identity.version}, found ${release.version}`);
  if (release.published) {
    problems.push(`${release.version}.md says published: true (the default). Write published: false; the release workflow lists the release once its download is verified`);
  }
  if (latestBuild !== undefined && release.build <= latestBuild) {
    problems.push(`${release.version}.md is build ${release.build}, but the live appcast already has build ${latestBuild}: use a higher build`);
  }
  return problems;
}

/**
 * The notes file once its download is published and verified: listed on the
 * website (the published: false line removed) and dated the day it shipped.
 * Only those two front matter lines change.
 */
export function markPublished(source: string, date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ReleaseError(`Not a date: ${date}`);
  const match = /^---\n([\s\S]*?\n)---\n/.exec(source);
  if (!match) throw new ReleaseError("The notes have no front matter");
  const front = match[1]!;
  if (!/^published: false\n/m.test(front)) throw new ReleaseError("The notes do not say published: false");
  if (!/^date: .*\n/m.test(front)) throw new ReleaseError("The notes have no date");
  const updated = front.replace(/^published: false\n/m, "").replace(/^date: .*\n/m, `date: ${date}\n`);
  return `---\n${updated}---\n${source.slice(match[0].length)}`;
}
