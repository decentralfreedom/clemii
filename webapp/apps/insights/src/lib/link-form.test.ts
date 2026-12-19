// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// INSIGHTS-FORM: the new-link form says no exactly where the CMS's API would
// (its 400 from the shared schema, its 422 from the shared rules), and only there.
import { describe, expect, test } from "bun:test";
import { checkLink, newLinkFields } from "@clemii/links";
import { draftProblems, emptyDraft, type Draft } from "./link-form";

const draft = (change: Partial<Draft>): Draft => ({ ...emptyDraft, name: "r/macapps launch post", sharedOn: "reddit", campaign: "launch-2026-12", ...change });

/** What the API would answer for the form's input: 400 (schema), 422 (rules) or 201. */
function api(input: Draft) {
  const body = {
    name: input.name, path: input.path, sharedOn: input.sharedOn, campaign: input.campaign.trim().toLowerCase(),
    ...(input.who.trim() ? { who: input.who } : {}), ...(input.content.trim() ? { content: input.content.trim().toLowerCase() } : {}),
    ...(input.shortCode.trim() ? { shortCode: input.shortCode.trim().toLowerCase() } : {}),
  };
  const parsed = newLinkFields.safeParse(body);
  if (!parsed.success) return 400;
  return checkLink(parsed.data).problem ? 422 : 201;
}

describe("the new-link form against the API's rules", () => {
  const cases: Array<[string, Partial<Draft>, Array<keyof Draft>]> = [
    ["a valid link", {}, []],
    ["no place", { sharedOn: "" }, ["sharedOn"]],
    ["no name", { name: "  " }, ["name"]],
    ["a campaign with spaces", { campaign: "launch 2026" }, ["campaign"]],
    ["an empty campaign", { campaign: "" }, ["campaign"]],
    ["content with an underscore", { content: "video_description" }, ["content"]],
    ["a creator without who", { sharedOn: "creator" }, ["who"]],
    ["a partner with spaces in who", { sharedOn: "partner", who: "Acme Inc" }, ["who"]],
    ["an ad with who", { sharedOn: "ad", who: "carbon" }, []],
    ["a creator without who and a bad campaign at once", { sharedOn: "creator", campaign: "Launch 2026" }, ["campaign", "who"]],
    ["another host", { path: "https://evil.example/" }, ["path"]],
    ["a protocol-relative address", { path: "//evil.example/" }, ["path"]],
    ["a short code of one character", { shortCode: "a" }, ["shortCode"]],
    ["a short code ending in a hyphen", { shortCode: "yt-" }, ["shortCode"]],
    ["a short code in capitals (lowercased, as the CMS does)", { shortCode: "YT-Demo" }, []],
    ["a campaign in capitals (lowercased before sending)", { campaign: "Launch" }, []],
  ];
  for (const [name, change, fields] of cases) {
    test(name, () => {
      const input = draft(change);
      expect(Object.keys(draftProblems(input)).sort()).toEqual([...fields].sort());
      // The form refuses exactly what the API refuses.
      if (input.sharedOn) expect(api(input) === 201).toBe(fields.length === 0);
    });
  }

  test("problems read as instructions for the field", () => {
    expect(draftProblems(draft({ sharedOn: "creator" })).who).toBe("A link for creator names who shares it: lowercase words joined by hyphens, e.g. creator-anna.");
    expect(draftProblems(draft({ campaign: "Launch 2026" })).campaign).toBe("Lowercase words joined by hyphens, e.g. launch-2026-12.");
  });
});
