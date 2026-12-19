// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Tracked links (CMS PRD: tracked links, short links): the places a link can
// be shared, the tags that follow from each, and the rules every new link
// meets. The CMS checks every write with these; the Insights form checks the
// same rules before it sends, so both say the same thing about the same input.
import { z } from "zod";

/** Where a link can be shared, and the tags that follow from it. */
export const sharedOn = {
  reddit: { source: "reddit", medium: "social" },
  linkedin: { source: "linkedin", medium: "social" },
  x: { source: "x", medium: "social" },
  hackernews: { source: "hackernews", medium: "social" },
  producthunt: { source: "producthunt", medium: "social" },
  bluesky: { source: "bluesky", medium: "social" },
  youtube: { source: "youtube", medium: "social" },
  newsletter: { source: "newsletter", medium: "email" },
  email: { source: "email", medium: "email" },
  // A creator's or partner's own name becomes the source.
  creator: { source: undefined, medium: "social" },
  partner: { source: undefined, medium: "referral" },
  ad: { source: undefined, medium: "cpc" },
} as const;
export type SharedOn = keyof typeof sharedOn;
export const sharedOnValues = Object.keys(sharedOn) as [SharedOn, ...SharedOn[]];

/** Whether a place needs `who`: its source is the creator's, partner's or advertiser's name. */
export const needsWho = (place: SharedOn) => sharedOn[place].source === undefined;

/** Lowercase words joined by hyphens, as tags are compared: "Launch" and "launch" would split one campaign in two. */
export const tagPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * A short link's code: lowercase letters, digits and hyphens, 2 to 48
 * characters, no hyphen at either end. Checked before any query.
 */
export const shortCodePattern = /^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/;

const tagMessage = "lowercase words joined by hyphens";
const codeMessage = "2 to 48 lowercase letters, digits or hyphens";

/**
 * The fields of a new link as the API reads them (a refused field is a 400).
 * A shape, not an object, so the CMS builds its OpenAPI schema from it.
 */
export const newLinkShape = {
  name: z.string().trim().min(1).max(120).describe("What the link is for, e.g. \"r/macapps launch post\""),
  path: z.string().min(1).max(300).describe("The destination's path on the website"),
  sharedOn: z.enum(sharedOnValues),
  who: z.string().max(60).optional().describe("For creator, partner and ad: their name as lowercase words joined by hyphens"),
  campaign: z.string().max(60).regex(tagPattern, tagMessage),
  content: z.string().max(60).regex(tagPattern, tagMessage).optional(),
  shortCode: z.string().max(48).regex(shortCodePattern, codeMessage).optional()
    .describe("The short link's code, e.g. yt-demo; left out, the CMS draws 6 random characters. Never changed or reused."),
};
export const shortCodeField = z.string().max(48).regex(shortCodePattern, codeMessage);

export const newLinkFields = z.object(newLinkShape);
export type NewLink = z.input<typeof newLinkFields>;

/** A rule a link breaks after its fields are valid (the API's 422), with the field it concerns. */
export type LinkProblem = { field: "path" | "who" | "campaign" | "content" | "shortCode"; message: string };

/** A link after its rules: trimmed, lowercased, with its source and medium. */
export type CheckedLink = {
  name: string; path: string; sharedOn: SharedOn; source: string; medium: string;
  campaign: string; content: string; shortCode: string | undefined;
};

/**
 * The rules beyond the fields: a path on the website, a `who` for creator,
 * partner and ad, tags in lowercase words. Returns the link as stored, or
 * the first problem (the API answers one at a time).
 */
export function checkLink(input: z.output<typeof newLinkFields>): { link: CheckedLink; problem?: undefined } | { link?: undefined; problem: LinkProblem } {
  const path = input.path.trim();
  // A path on our website only: an address elsewhere would lose its host and point somewhere else.
  if (!/^\/(?!\/)/.test(path)) return { problem: { field: "path", message: "The destination must be a path on the website, e.g. /blog/<slug>." } };
  const preset = sharedOn[input.sharedOn];
  const who = input.who?.trim().toLowerCase();
  if (preset.source === undefined && !(who && tagPattern.test(who))) {
    return { problem: { field: "who", message: `A link for ${input.sharedOn} names who shares it: lowercase words joined by hyphens, e.g. creator-anna.` } };
  }
  const campaign = input.campaign.trim().toLowerCase();
  const content = input.content?.trim().toLowerCase() ?? "";
  for (const [field, value] of [["campaign", campaign], ["content", content]] as const) {
    if (value && !tagPattern.test(value)) return { problem: { field, message: `The ${field} must be lowercase words joined by hyphens, e.g. launch-2026-12.` } };
  }
  let shortCode: string | undefined;
  if (input.shortCode !== undefined) {
    shortCode = input.shortCode.trim().toLowerCase();
    if (!shortCodePattern.test(shortCode)) return { problem: { field: "shortCode", message: "A short code is 2 to 48 lowercase letters, digits or hyphens, e.g. yt-demo." } };
  }
  return { link: {
    name: input.name.trim(), path, sharedOn: input.sharedOn, source: preset.source ?? who!, medium: preset.medium,
    campaign, content, shortCode,
  } };
}

/** The query a link carries, in the order the builder shows them. */
export function linkQuery(link: { source: string; medium: string; campaign: string; content: string }) {
  const query = new URLSearchParams({ utm_source: link.source, utm_medium: link.medium, utm_campaign: link.campaign });
  if (link.content) query.set("utm_content", link.content);
  return `?${query}`;
}
