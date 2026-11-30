// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAllReleaseNotes, ReleaseNotesError } from "./files.ts";
import { catalogProblems, displayDate, displayVersion, parseReleaseNotes, type ReleaseNotes } from "./release-notes.ts";
import { discordMessage, githubReleaseBody, sparkleMarkdown } from "./render.ts";

const front = (extra = "") => `---
version: 0.2.0-beta.3
build: 42
date: 2027-01-05
channel: Public beta
title: A good release.
summary: Everything you need to know about this release, in one sentence.
${extra}---
`;
const valid = `${front()}
## New

- **A new thing.** It does something useful for you.

## Fixed

- **An old bug.** It is gone.

## Good to know

- Sign in once more after updating.
`;

function parsed(source: string, fileName = "0.2.0-beta.3.md") {
  return parseReleaseNotes(source, fileName);
}

describe("release notes format", () => {
  test("every release in macos/release-notes is valid", () => {
    const releases = readAllReleaseNotes();
    expect(releases.length).toBeGreaterThan(0);
    expect(releases.map((release) => release.build)).toEqual([...releases.map((release) => release.build)].sort((a, b) => b - a));
  });

  test("parses front matter, sections and notes", () => {
    const { release, problems } = parsed(valid);
    expect(problems).toEqual([]);
    expect(release).toMatchObject({
      slug: "0.2.0-beta.3",
      displayVersion: "0.2 beta 3",
      displayDate: "5 January 2027",
      image: "duo",
      published: true,
      visibility: "private",
      sections: [
        { label: "New", items: [{ title: "A new thing", detail: "It does something useful for you." }] },
        { label: "Fixed", items: [{ title: "An old bug", detail: "It is gone." }] },
      ],
      notes: ["Sign in once more after updating."],
    });
  });

  test.each([
    ["an em dash", valid.replace("useful", "useful \u2014 really"), "em or en dash"],
    ["a pull request number", valid.replace("It is gone.", "It is gone (#221)."), "pull request numbers"],
    ["a link", valid.replace("It is gone.", "See https://example.com."), "plain text"],
    ["sections out of order", valid.replace("## New", "## Improved").replace("## Fixed", "## New"), "out of order"],
    ["an unknown section", valid.replace("## Fixed", "## Changed"), "use only the sections"],
    ["a repeated section", valid.replace("## Fixed", "## New"), "out of order or repeated"],
    ["an item without a bold title", valid.replace("- **An old bug.** It is gone.", "- An old bug is gone."), "Short title."],
    ["a title without a full stop", valid.replace("**An old bug.**", "**An old bug**"), "Short title."],
    ["text outside the sections", valid.replace("\n## New", "Welcome!\n\n## New"), "under a section heading"],
    ["an empty section", valid.replace("- **An old bug.** It is gone.\n", ""), "has no items"],
    ["no changes", `${front()}\n## Good to know\n\n- A note.\n`, "at least one of"],
    ["an unknown field", valid.replace("channel:", "author: me\nchannel:"), "Unrecognized key"],
    ["an unknown image", valid.replace("channel:", "image: mystery\nchannel:"), "image"],
    ["a malformed version", valid.replace("0.2.0-beta.3", "0.2-beta"), "version"],
    ["a summary without a full stop", valid.replace("in one sentence.", "in one sentence"), "full stop"],
  ])("rejects %s", (_, source, problem) => {
    const { release, problems } = parsed(source);
    expect(release).toBeUndefined();
    expect(problems.join("\n")).toContain(problem);
  });

  test("the file is named after its version", () => {
    expect(parsed(valid, "beta.md").problems).toEqual(["name the file 0.2.0-beta.3.md"]);
  });

  test("builds are unique and dated in order", () => {
    const release = parsed(valid).release!;
    expect(catalogProblems([release, { ...release, version: "0.2.0-beta.4" }])).toEqual(["0.2.0-beta.3 and 0.2.0-beta.4 share build 42"]);
    expect(catalogProblems([release, { ...release, version: "0.2.0-beta.4", build: 43, date: "2027-01-01" }]))
      .toEqual(["0.2.0-beta.4 (build 43) is dated before 0.2.0-beta.3 (build 42)"]);
  });

  test("a folder with a broken file lists every problem", () => {
    const directory = mkdtempSync(join(tmpdir(), "release-notes-"));
    writeFileSync(join(directory, "0.2.0-beta.3.md"), valid.replace("## Fixed", "## Changed"));
    writeFileSync(join(directory, "notes.txt"), "");
    expect(() => readAllReleaseNotes(directory)).toThrow(ReleaseNotesError);
    try { readAllReleaseNotes(directory); } catch (error) {
      expect((error as ReleaseNotesError).problems).toEqual([
        "0.2.0-beta.3.md: line 14: use only the sections \"## New\", \"## Improved\", \"## Fixed\", \"## Good to know\"",
        "notes.txt: only <version>.md files belong here",
      ]);
    }
  });

  test("reads versions and dates for people", () => {
    expect(displayVersion("0.1.0-alpha.11")).toBe("0.1 alpha 11");
    expect(displayVersion("1.0.0")).toBe("1.0");
    expect(displayVersion("1.2.3-rc.1")).toBe("1.2.3 rc 1");
    expect(displayDate("2026-11-04")).toBe("4 November 2026");
  });
});

describe("rendering", () => {
  const release = parsed(valid).release!;

  test("Sparkle shows the headline, summary and sections, never the front matter", () => {
    expect(sparkleMarkdown(release)).toBe(`# A good release.

Everything you need to know about this release, in one sentence.

## New

- **A new thing.** It does something useful for you.

## Fixed

- **An old bug.** It is gone.

## Good to know

- Sign in once more after updating.
`);
  });

  test("the GitHub release links to the release page", () => {
    const body = githubReleaseBody(release);
    expect(body).toStartWith("**A good release.** Everything you need");
    expect(body).toContain("### Fixed\n\n- **An old bug.** It is gone.");
    expect(body).toEndWith("[clemii.com](https://clemii.com/releases/0.2.0-beta.3).\n");
  });

  test("Discord gets one embed with at most five item titles", () => {
    const many: ReleaseNotes = { ...release, sections: [{ label: "New", items: Array.from({ length: 7 }, (_, index) => ({ title: `Item ${index + 1}`, detail: "Detail." })) }] };
    const [embed] = discordMessage(many).embeds;
    expect(embed).toEqual({
      title: "clemii 0.2 beta 3: A good release",
      url: "https://clemii.com/releases/0.2.0-beta.3",
      description: "Everything you need to know about this release, in one sentence.\n\n- Item 1\n- Item 2\n- Item 3\n- Item 4\n- Item 5\n\nAnd 2 more on the release page.",
      color: 0x5b47e0,
      image: { url: "https://clemii.com/media/releases/duo.jpg" },
      timestamp: "2027-01-05T12:00:00.000Z",
    });
    expect(discordMessage(many).allowed_mentions).toEqual({ parse: [] });
  });
});
