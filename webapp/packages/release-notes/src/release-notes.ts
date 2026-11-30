// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The release notes format: one Markdown file per release in macos/release-notes,
// named <version>.md. Front matter describes the release; the body holds only
// the sections below, each a list of short items written for the people using
// clemii. The update dialog, the website, GitHub and Discord all read it.
// Free of Node-only dependencies.
import { parse as parseYaml } from "yaml";
import { z } from "zod";

/** The brothers' pictures a release can wear (the website's media/releases/<image>.webp and .jpg). */
export const releaseImages = [
  "duo",
  "clemii-cheering",
  "clemii-waving",
  "clemii-thinking",
  "clemii-presenting",
  "clemii-listening",
  "big-cheering",
  "big-pointing",
  "big-presenting",
] as const;
export type ReleaseImage = (typeof releaseImages)[number];

/** Change sections, in the order they must appear. */
export const changeSections = ["New", "Improved", "Fixed"] as const;
export type ChangeSection = (typeof changeSections)[number];
/** The optional closing section: what to know before installing or after updating. */
export const notesSection = "Good to know";

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-(alpha|beta|rc)\.[1-9]\d*)?$/;

const frontMatter = z.object({
  version: z.string().regex(versionPattern, "use MAJOR.MINOR.PATCH, optionally -alpha.N, -beta.N or -rc.N"),
  build: z.number().int().positive(),
  date: z.iso.date(),
  channel: z.string().min(3).max(40),
  title: z.string().min(3).max(60).regex(/[.!?]$/, "end the title with a full stop"),
  summary: z.string().min(40).max(240).regex(/\.$/, "end the summary with a full stop"),
  image: z.enum(releaseImages).default("duo"),
  /** Listed on the website. Set it only once the release's immutable download is published and verified. */
  published: z.boolean().default(true),
  /** Whether search engines may index the release pages. */
  visibility: z.enum(["private", "public"]).default("private"),
}).strict();

export type ReleaseItem = { title: string; detail: string };
export type ReleaseNotes = z.infer<typeof frontMatter> & {
  slug: string;
  displayVersion: string;
  displayDate: string;
  sections: { label: ChangeSection; items: ReleaseItem[] }[];
  notes: string[];
};

const maxTitle = 60;
const maxDetail = 300;
const maxItems = 8;

/** Wording every release shares: plain text, no internals, no em or en dashes. */
function textProblems(text: string) {
  const problems: string[] = [];
  if (/[\u2013\u2014]/.test(text)) problems.push("use a plain dash, not an em or en dash");
  if (/#\d+\b|\bPR\b|\bpull request\b/i.test(text)) problems.push("leave out pull request numbers: write for the people using clemii");
  if (/https?:\/\/|\[[^\]]*\]\(|<|`/.test(text)) problems.push("write plain text: no links, HTML or code");
  if (/\*\*/.test(text)) problems.push("only an item's title is bold");
  return problems;
}

/** "0.1.0-alpha.11" reads "0.1 alpha 11"; "1.2.3" stays "1.2.3". */
export function displayVersion(version: string) {
  const [core, prerelease] = version.split("-", 2) as [string, string | undefined];
  const [major, minor, patch] = core.split(".");
  const number = patch === "0" ? `${major}.${minor}` : core;
  return prerelease ? `${number} ${prerelease.replace(".", " ")}` : number;
}

/** "2026-11-30" reads "30 November 2026". */
export function displayDate(date: string) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${date}T00:00:00Z`));
}

/** The text up to the first full stop, question or exclamation mark: an item's title without it. */
export function plainTitle(title: string) {
  return title.replace(/\.$/, "");
}

/**
 * Parses and checks one release notes file. `fileName` (for example
 * 0.1.0-alpha.11.md) must match the version. Problems carry no file prefix.
 */
export function parseReleaseNotes(source: string, fileName?: string): { release?: ReleaseNotes; problems: string[] } {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source.replace(/\r\n/g, "\n"));
  if (!match) return { problems: ["start with front matter between --- lines"] };
  let data: unknown;
  try {
    data = parseYaml(match[1]!);
  } catch (error) {
    return { problems: [`front matter: ${(error as Error).message}`] };
  }
  const front = frontMatter.safeParse(data);
  if (!front.success) {
    return { problems: front.error.issues.map((issue) => `front matter ${issue.path.join(".") || "(root)"}: ${issue.message}`) };
  }
  const problems: string[] = [];
  const { title, summary, version } = front.data;
  if (fileName !== undefined && fileName !== `${version}.md`) problems.push(`name the file ${version}.md`);
  for (const [field, text] of [["title", title], ["summary", summary]] as const) {
    for (const problem of textProblems(text)) problems.push(`front matter ${field}: ${problem}`);
  }

  const sections: ReleaseNotes["sections"] = [];
  const notes: string[] = [];
  const order = [...changeSections, notesSection];
  const invalid = "(invalid section)";
  let current: string | undefined;
  let position = -1;
  // Line numbers count from the top of the file: the front matter and its two --- lines come first.
  const firstBodyLine = match[1]!.split("\n").length + 3;
  match[2]!.split("\n").forEach((line, index) => {
    const where = `line ${firstBodyLine + index}`;
    if (!line.trim()) return;
    const heading = /^## (.+)$/.exec(line);
    if (heading) {
      const label = heading[1]!.trim();
      const at = order.indexOf(label);
      if (at < 0 || at <= position) {
        problems.push(at < 0
          ? `${where}: use only the sections ${order.map((name) => `"## ${name}"`).join(", ")}`
          : `${where}: "## ${label}" is out of order or repeated (order: ${order.join(", ")})`);
        current = invalid;
      } else {
        position = at;
        current = label;
        if (label !== notesSection) sections.push({ label: label as ChangeSection, items: [] });
      }
      return;
    }
    if (!current) {
      problems.push(`${where}: put everything under a section heading; the title and summary live in the front matter`);
      return;
    }
    if (current === invalid) return;
    if (current === notesSection) {
      const note = /^- (\S.*)$/.exec(line);
      if (!note) problems.push(`${where}: write each note as "- One or two sentences."`);
      else {
        const text = note[1]!.trim();
        if (text.length > maxDetail) problems.push(`${where}: keep a note under ${maxDetail} characters`);
        if (!/[.!?]$/.test(text)) problems.push(`${where}: end the note with a full stop`);
        for (const problem of textProblems(text)) problems.push(`${where}: ${problem}`);
        notes.push(text);
      }
      return;
    }
    const item = /^- \*\*([^*]+?[.!?])\*\* (\S.*)$/.exec(line);
    if (!item) {
      problems.push(`${where}: write each item as "- **Short title.** One or two sentences."`);
      return;
    }
    const [itemTitle, detail] = [item[1]!.trim(), item[2]!.trim()];
    if (itemTitle.length > maxTitle) problems.push(`${where}: keep the item title under ${maxTitle} characters`);
    if (detail.length > maxDetail) problems.push(`${where}: keep the item under ${maxDetail} characters`);
    if (!/[.!?"”]$/.test(detail)) problems.push(`${where}: end the item with a full stop`);
    for (const problem of [...textProblems(itemTitle), ...textProblems(detail)]) problems.push(`${where}: ${problem}`);
    sections.at(-1)!.items.push({ title: plainTitle(itemTitle), detail });
  });
  if (sections.length === 0) problems.push(`list the changes under at least one of ${changeSections.map((name) => `"## ${name}"`).join(", ")}`);
  for (const section of sections) {
    if (section.items.length === 0) problems.push(`"## ${section.label}" has no items; remove the empty section`);
    if (section.items.length > maxItems) problems.push(`"## ${section.label}" has more than ${maxItems} items; keep the notes short`);
  }
  if (position === order.length - 1 && notes.length === 0) problems.push(`"## ${notesSection}" has no notes; remove the empty section`);
  if (problems.length) return { problems };
  return {
    release: {
      ...front.data,
      slug: version,
      displayVersion: displayVersion(version),
      displayDate: displayDate(front.data.date),
      sections,
      notes,
    },
    problems,
  };
}

/** Rules that relate the releases to each other. `releases` must be every release. */
export function catalogProblems(releases: readonly ReleaseNotes[]) {
  const problems: string[] = [];
  const byBuild = [...releases].sort((a, b) => a.build - b.build);
  byBuild.forEach((release, index) => {
    const previous = byBuild[index - 1];
    if (!previous) return;
    if (previous.build === release.build) problems.push(`${previous.version} and ${release.version} share build ${release.build}`);
    if (previous.date > release.date) problems.push(`${release.version} (build ${release.build}) is dated before ${previous.version} (build ${previous.build})`);
  });
  return problems;
}
