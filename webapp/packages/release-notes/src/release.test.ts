// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { parseReleaseNotes } from "./release-notes.ts";
import { latestFeedBuild, markPublished, ReleaseError, releaseIdentity, releaseProblems } from "./release.ts";

const notes = (extra = "published: false\n") => `---
version: 0.1.0-alpha.15
build: 24
date: 2026-12-08
channel: Private alpha
title: A good release.
summary: Everything you need to know about this release, in one sentence.
${extra}---

## Fixed

- **An old bug.** It is gone.
`;

const parsed = (source: string) => parseReleaseNotes(source, "0.1.0-alpha.15.md").release!;

describe("release identity from a tag", () => {
  test("a prerelease tag names the version, slug and the channel About shows", () => {
    expect(releaseIdentity("v0.1.0-alpha.15")).toEqual({
      tag: "v0.1.0-alpha.15", version: "0.1.0-alpha.15", marketingVersion: "0.1.0", slug: "alpha.15", channel: "Alpha 15",
    });
    expect(releaseIdentity("v0.2.0-rc.1")).toMatchObject({ slug: "rc.1", channel: "RC 1" });
    expect(releaseIdentity("v0.3.0-beta.2")).toMatchObject({ slug: "beta.2", channel: "Beta 2" });
  });

  test("a stable tag has no slug and no channel", () => {
    expect(releaseIdentity("v1.0.0")).toEqual({ tag: "v1.0.0", version: "1.0.0", marketingVersion: "1.0.0", slug: "", channel: "" });
  });

  test("anything else is refused", () => {
    for (const tag of ["0.1.0-alpha.15", "v0.1", "v0.1.0-alpha", "v0.1.0-alpha.0", "v0.1.0-dev.1", "v01.1.0", "v0.1.0-alpha.15 ", "v0.1.0+build.3"]) {
      expect(() => releaseIdentity(tag), tag).toThrow(ReleaseError);
    }
  });
});

describe("live appcast", () => {
  test("the first item is the latest build", () => {
    const feed = `<rss><channel><title>clemii</title>
      <item><title>0.1.0</title><sparkle:version>22</sparkle:version></item>
      <item><title>0.1.0</title><sparkle:version>21</sparkle:version></item></channel></rss>`;
    expect(latestFeedBuild(feed)).toBe(22);
    expect(latestFeedBuild("<rss><channel><title>clemii</title></channel></rss>")).toBeUndefined();
    expect(() => latestFeedBuild("<item><sparkle:version>2a</sparkle:version></item>")).toThrow(ReleaseError);
  });
});

describe("what a tag may release", () => {
  const identity = releaseIdentity("v0.1.0-alpha.15");

  test("unpublished notes with a newer build pass", () => {
    expect(releaseProblems(identity, parsed(notes()), 22)).toEqual([]);
    expect(releaseProblems(identity, parsed(notes()), undefined)).toEqual([]);
  });

  test("notes the website already lists, or published by default, are refused", () => {
    expect(releaseProblems(identity, parsed(notes("")), 22)).toEqual([expect.stringContaining("published: false")]);
    expect(releaseProblems(identity, parsed(notes("published: true\n")), 22)).toHaveLength(1);
  });

  test("a build the live appcast already has is refused", () => {
    expect(releaseProblems(identity, parsed(notes()), 24)).toEqual([expect.stringContaining("already has build 24")]);
  });

  test("notes for another version are refused", () => {
    expect(releaseProblems(releaseIdentity("v0.1.0-alpha.16"), parsed(notes()), 22)).toEqual([expect.stringContaining("needs notes for 0.1.0-alpha.16")]);
  });
});

describe("listing a verified release", () => {
  test("removes published: false and dates the notes, changing nothing else", () => {
    const listed = markPublished(notes(), "2026-12-10");
    expect(listed).toBe(notes("").replace("date: 2026-12-08", "date: 2026-12-10"));
    expect(parsed(listed)).toMatchObject({ published: true, date: "2026-12-10" });
  });

  test("refuses notes that are not waiting to be listed", () => {
    expect(() => markPublished(notes(""), "2026-12-10")).toThrow("published: false");
    expect(() => markPublished(notes(), "10.12.2026")).toThrow(ReleaseError);
    expect(() => markPublished("## Fixed\n", "2026-12-10")).toThrow("front matter");
  });

  test("a published: false line in the body is left alone", () => {
    const source = `${notes()}\n## Good to know\n\n- published: false is how we hide drafts.\n`;
    expect(markPublished(source, "2026-12-10")).toContain("- published: false is how we hide drafts.");
  });
});
