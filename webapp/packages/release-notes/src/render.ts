// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The same release notes, shaped for each place that shows them.
import { notesSection, type ReleaseNotes } from "./release-notes.ts";

export const siteOrigin = "https://clemii.com";
/** clemii's violet, the middle of the logo's globe. */
export const brandColor = 0x5b47e0;

export const releasePagePath = (release: ReleaseNotes) => `/releases/${release.slug}`;
export const releasePageURL = (release: ReleaseNotes, origin = siteOrigin) => `${origin}${releasePagePath(release)}`;
/** The release's picture: WebP on the website, JPEG where other services show it. */
export const releaseImagePath = (release: Pick<ReleaseNotes, "image">, format: "webp" | "jpg") => `/media/releases/${release.image}.${format}`;
export const releaseImageURL = (release: ReleaseNotes, origin = siteOrigin) => `${origin}${releaseImagePath(release, "jpg")}`;
/** "clemii 0.1 alpha 11: No more password prompts" */
export const releaseHeadline = (release: ReleaseNotes) => `clemii ${release.displayVersion}: ${release.title.replace(/\.$/, "")}`;
export const releaseTag = (release: ReleaseNotes) => `v${release.version}`;
export const isPrerelease = (release: ReleaseNotes) => release.version.includes("-");

/** An item title as written in the source: with its full stop. */
const sentence = (title: string) => /[!?]$/.test(title) ? title : `${title}.`;

function itemLines(release: ReleaseNotes, heading: string) {
  const blocks = release.sections.map((section) => [
    `${heading} ${section.label}`,
    "",
    ...section.items.map((item) => `- **${sentence(item.title)}** ${item.detail}`),
  ].join("\n"));
  if (release.notes.length) blocks.push([`${heading} ${notesSection}`, "", ...release.notes.map((note) => `- ${note}`)].join("\n"));
  return blocks;
}

/** What Sparkle's update dialog shows: the headline, the summary and every section. */
export function sparkleMarkdown(release: ReleaseNotes) {
  return [`# ${release.title}`, release.summary, ...itemLines(release, "##")].join("\n\n") + "\n";
}

/** The GitHub release body. GitHub appends the generated developer notes after it. */
export function githubReleaseBody(release: ReleaseNotes, origin = siteOrigin) {
  return [
    `**${release.title}** ${release.summary}`,
    ...itemLines(release, "###"),
    `Read these notes with pictures on [clemii.com](${releasePageURL(release, origin)}).`,
  ].join("\n\n") + "\n";
}

const maxDiscordItems = 5;

/** The Discord announcement: one embed with the summary and the first item titles. */
export function discordMessage(release: ReleaseNotes, origin = siteOrigin) {
  const items = release.sections.flatMap((section) => section.items);
  const listed = items.slice(0, maxDiscordItems).map((item) => `- ${item.title}`);
  const more = items.length - listed.length;
  const description = [
    release.summary,
    listed.join("\n"),
    ...(more > 0 ? [`And ${more} more on the release page.`] : []),
  ].join("\n\n");
  return {
    // An announcement never pings anyone.
    allowed_mentions: { parse: [] as string[] },
    embeds: [{
      title: releaseHeadline(release),
      url: releasePageURL(release, origin),
      description,
      color: brandColor,
      image: { url: releaseImageURL(release, origin) },
      timestamp: `${release.date}T12:00:00.000Z`,
    }],
  };
}
