// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { checkLink, linkQuery, needsWho, newLinkFields, sharedOnValues } from "./links.ts";

const base = { name: "r/macapps launch post", path: "/blog/dictate-on-mac", sharedOn: "reddit" as const, campaign: "launch-2026-12" };

describe("new link fields (the API's 400)", () => {
  test("accept a link from a fixed place with lowercase hyphen tags", () => {
    expect(newLinkFields.safeParse(base).success).toBe(true);
    expect(newLinkFields.safeParse({ ...base, content: "video-description", shortCode: "yt-demo" }).success).toBe(true);
  });

  test("refuse unknown places, tags with capitals or spaces, and malformed short codes", () => {
    for (const input of [
      { ...base, sharedOn: "myspace" }, { ...base, campaign: "Launch 2026" }, { ...base, campaign: "launch_2026" },
      { ...base, content: "-x" }, { ...base, shortCode: "a" }, { ...base, shortCode: "-ab" }, { ...base, shortCode: "Ab" },
      { ...base, shortCode: "x".repeat(49) }, { ...base, name: "   " }, { ...base, path: "" },
    ]) expect({ input, ok: newLinkFields.safeParse(input).success }).toEqual({ input, ok: false });
  });
});

describe("link rules (the API's 422)", () => {
  const check = (input: Record<string, unknown>) => checkLink(newLinkFields.parse(input));

  test("tags follow from the place; creator, partner and ad add who as the source", () => {
    expect(check(base).link).toEqual({ ...base, source: "reddit", medium: "social", content: "", shortCode: undefined });
    expect(check({ ...base, sharedOn: "creator", who: " Creator-Anna " }).link).toMatchObject({ source: "creator-anna", medium: "social" });
    expect(check({ ...base, sharedOn: "partner", who: "acme" }).link).toMatchObject({ source: "acme", medium: "referral" });
    expect(check({ ...base, sharedOn: "ad", who: "carbon" }).link).toMatchObject({ source: "carbon", medium: "cpc" });
    expect(sharedOnValues.filter(needsWho)).toEqual(["creator", "partner", "ad"]);
  });

  test("who is required, and lowercase words, where the place needs it", () => {
    expect(check({ ...base, sharedOn: "creator" }).problem?.field).toBe("who");
    expect(check({ ...base, sharedOn: "creator", who: "Anna Smith" }).problem?.field).toBe("who");
    // Places with their own source ignore who.
    expect(check({ ...base, who: "Anyone At All" }).link?.source).toBe("reddit");
  });

  test("the destination is a path on the website, never another host", () => {
    for (const path of ["https://evil.example/", "//evil.example/", "blog/x"]) expect(check({ ...base, path }).problem?.field).toBe("path");
    expect(check({ ...base, path: " / " }).link?.path).toBe("/");
  });

  test("the query lists the tags in the builder's order", () => {
    expect(linkQuery({ source: "reddit", medium: "social", campaign: "launch", content: "" })).toBe("?utm_source=reddit&utm_medium=social&utm_campaign=launch");
    expect(linkQuery({ source: "x", medium: "social", campaign: "launch", content: "bio" })).toBe("?utm_source=x&utm_medium=social&utm_campaign=launch&utm_content=bio");
  });
});
