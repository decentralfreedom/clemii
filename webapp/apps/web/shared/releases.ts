// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026 Clemens Kressmann
import { releaseNotes } from "./releases.generated.ts";

export type ReleaseVisibility = "private" | "public";

export type ReleaseSection = {
  label: "New" | "Improved" | "Fixed";
  items: readonly {
    title: string;
    detail: string;
  }[];
};

/** One release, as macos/release-notes/<version>.md describes it, with what the website adds. */
export type ClemiiRelease = {
  slug: string;
  version: string;
  displayVersion: string;
  build: number;
  releasedAt: string;
  displayDate: string;
  channel: string;
  visibility: ReleaseVisibility;
  title: string;
  summary: string;
  /** The brothers' picture: public/media/releases/<image>.webp and .jpg. */
  image: string;
  downloadURL: string;
  downloadName: string;
  systemRequirements: string;
  sections: readonly ReleaseSection[];
  /** "Good to know": what to expect before installing or after updating. */
  notes: readonly string[];
};

/** Builds before this one were published as hush, from updates.behu.sh. */
const firstClemiiBuild = 19;

function download(version: string, build: number) {
  const [origin, name] = build < firstClemiiBuild ? ["https://updates.behu.sh", "hush"] : ["https://updates.clemii.com", "clemii"];
  const downloadName = `${name}-${version}-build.${build}.dmg`;
  return { downloadName, downloadURL: `${origin}/downloads/${downloadName}` };
}

// The catalogue comes from macos/release-notes (bun run releases:generate). A
// release is listed only once its file says published: true, which is set after
// its immutable download is published and verified. Older unnotarized builds
// have been withdrawn from the website.
export const releases: readonly ClemiiRelease[] = releaseNotes.map((release) => ({
  ...release,
  releasedAt: release.date,
  ...download(release.version, release.build),
  systemRequirements: "Apple silicon and macOS 15 or later",
}));

export const latestRelease: ClemiiRelease | undefined = releases.at(0);

export function releasePath(release: ClemiiRelease) {
  return `/releases/${release.slug}`;
}

/** The release's picture on the website (WebP) or for link previews (JPEG), both 1200x630. */
export function releaseImagePath(release: Pick<ClemiiRelease, "image">, format: "webp" | "jpg" = "webp") {
  return `/media/releases/${release.image}.${format}`;
}

export function findRelease(slug: string) {
  return releases.find((release) => release.slug === slug);
}

/**
 * Where download buttons point: the website counts the download (PRD R10,
 * "downloads" means a download started) and redirects to the latest release's
 * exact immutable DMG. `from` is the path of the page the button is on;
 * `campaign`, that page's campaign tags (shared/campaign.ts), if any; `via`,
 * where the visitor came from (server/download-source.ts), used only when the
 * page has no campaign tags, which take precedence.
 */
export function downloadPath(from: string, campaign = "", via = "") {
  const source = campaign ? campaign.replace(/^\?/, "&") : via ? `&via=${encodeURIComponent(via)}` : "";
  return `/download?from=${encodeURIComponent(from)}${source}`;
}

/** The meta tag through which the server tells a page's download buttons where the visitor came from. */
export const downloadSourceMeta = "clemii-download-source";
