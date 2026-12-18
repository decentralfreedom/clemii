// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The new-link form's checks: the CMS's own schema and rules from
// @clemii/links (its API's 400 and 422), never a copy, with each problem
// put on the field it is about in words for the form.
import { checkLink, newLinkFields, type SharedOn } from "@clemii/links";

export type Draft = { name: string; path: string; sharedOn: SharedOn | ""; who: string; campaign: string; content: string; shortCode: string };
export const emptyDraft: Draft = { name: "", path: "/", sharedOn: "", who: "", campaign: "", content: "", shortCode: "" };

/** The form's problems by field, from the same rules the CMS checks (the API's 400 and 422). */
export function draftProblems(draft: Draft): Partial<Record<keyof Draft, string>> {
  if (!draft.sharedOn) return { sharedOn: "Choose where the link is shared." };
  const input = {
    name: draft.name, path: draft.path, sharedOn: draft.sharedOn, campaign: draft.campaign.trim().toLowerCase(),
    ...(draft.who.trim() ? { who: draft.who } : {}), ...(draft.content.trim() ? { content: draft.content.trim().toLowerCase() } : {}),
    ...(draft.shortCode.trim() ? { shortCode: draft.shortCode.trim().toLowerCase() } : {}),
  };
  const problems: Partial<Record<keyof Draft, string>> = {};
  const parsed = newLinkFields.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as keyof Draft;
      problems[field] ??= field === "name" ? "Name the link: what is it for?" : field === "campaign" && !input.campaign ? "Name the campaign, e.g. launch-2026-12."
        : field === "campaign" || field === "content" ? "Lowercase words joined by hyphens, e.g. launch-2026-12."
        : field === "shortCode" ? "2 to 48 lowercase letters, digits or hyphens, e.g. yt-demo." : issue.message;
    }
  }
  // The rules beyond the fields (the API's 422), checked even while a field is still wrong, so every problem shows at once.
  const rules = checkLink(parsed.success ? parsed.data : { name: "x", path: draft.path, sharedOn: draft.sharedOn, campaign: "x", ...(draft.who.trim() ? { who: draft.who } : {}) });
  if (rules.problem) problems[rules.problem.field] ??= rules.problem.message;
  return problems;
}
