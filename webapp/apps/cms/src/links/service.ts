// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Tracked links (PRD: tracked links): the links we share, tagged from a fixed
// list so the traffic sources stay clean. Where a link is shared decides its
// utm_source and utm_medium; the campaign and the optional content are short
// lowercase words. The tags are those the website keeps (apps/web
// shared/campaign.ts) and the CMS turns into channels (traffic/channels.ts).
import { and, eq, isNull } from "drizzle-orm";
import type { Actor } from "../auth/tokens";
import { recordAudit } from "../audit/log";
import type { Database } from "../db/client";
import { trackedLinks } from "../db/schema";
import { PostError } from "../posts/errors";
import { pagePathOf, postPathIndex } from "../posts/paths";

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

/** Lowercase words joined by hyphens, as tags are compared: "Launch" and "launch" would split one campaign in two. */
export const tagPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * A short link's code (PRD: short links): lowercase letters, digits and hyphens,
 * 2 to 48 characters, no hyphen at either end. Checked before any query.
 */
export const shortCodePattern = /^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/;

/** Letters and digits that cannot be misread for one another (no 0/o, 1/l/i). */
const codeAlphabet = "abcdefghjkmnpqrstuvwxyz23456789";

/** A random code of 6 characters, about 887 million of them: a clash is rare and drawn again. */
export function randomShortCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => codeAlphabet[byte % codeAlphabet.length]).join("");
}

/** The code a person or agent asked for, checked; undefined draws one. */
function requestedCode(code: string | undefined) {
  if (code === undefined) return undefined;
  const value = code.trim().toLowerCase();
  if (!shortCodePattern.test(value)) throw new PostError(422, "invalid_short_code", "A short code is 2 to 48 lowercase letters, digits or hyphens, e.g. yt-demo.");
  return value;
}

/** The unique index a failed write hit (postgres.js names it), or undefined for any other error. */
function violatedIndex(error: unknown) {
  const cause = (error as { cause?: { code?: string; constraint_name?: string } }).cause ?? (error as { code?: string; constraint_name?: string });
  return cause.code === "23505" ? cause.constraint_name ?? "" : undefined;
}

const codeTaken = () => new PostError(409, "short_code_taken", "This short code is taken; short codes are never reused. Choose another.");

/** The code to store: the one asked for if free, else a random one nobody holds. */
async function freeCode(tx: Pick<Database, "select">, wanted: string | undefined) {
  const held = async (code: string) => (await tx.select({ id: trackedLinks.id }).from(trackedLinks).where(eq(trackedLinks.shortCode, code))).length > 0;
  if (wanted !== undefined) {
    if (await held(wanted)) throw codeTaken();
    return wanted;
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomShortCode();
    if (!(await held(code))) return code;
  }
  throw new Error("No free short code after 5 draws");
}

export type NewLink = { name: string; path: string; sharedOn: SharedOn; who?: string; campaign: string; content?: string; shortCode?: string };

/** The query a link carries, in the order the builder shows them. */
export function linkQuery(link: { source: string; medium: string; campaign: string; content: string }) {
  const query = new URLSearchParams({ utm_source: link.source, utm_medium: link.medium, utm_campaign: link.campaign });
  if (link.content) query.set("utm_content", link.content);
  return `?${query}`;
}

export async function createLink(db: Database, input: NewLink, actor: Actor) {
  // A path on our website only: an address elsewhere would lose its host here and point somewhere else.
  const path = /^\/(?!\/)/.test(input.path.trim()) ? pagePathOf(input.path.trim()) : undefined;
  if (!path) throw new PostError(422, "invalid_link", "The destination must be a path on the website, e.g. /blog/<slug>.");
  const preset = sharedOn[input.sharedOn];
  const who = input.who?.trim().toLowerCase();
  if (preset.source === undefined && !(who && tagPattern.test(who))) {
    throw new PostError(422, "invalid_link", `A link for ${input.sharedOn} names who shares it: lowercase words joined by hyphens, e.g. creator-anna.`);
  }
  const campaign = input.campaign.trim().toLowerCase();
  const content = input.content?.trim().toLowerCase() ?? "";
  for (const [label, value] of [["campaign", campaign], ["content", content]] as const) {
    if (value && !tagPattern.test(value)) throw new PostError(422, "invalid_link", `The ${label} must be lowercase words joined by hyphens, e.g. launch-2026-12.`);
  }
  const wanted = requestedCode(input.shortCode);
  const postId = (await postPathIndex(db)).get(path) ?? null;
  const row = { name: input.name.trim(), path, postId, sharedOn: input.sharedOn, source: preset.source ?? who!, medium: preset.medium, campaign, content, createdBy: actor.name };
  const duplicate = () => new PostError(409, "link_exists", "A link with these tags to this page exists already: share that one, or set a different content tag.");
  return db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: trackedLinks.id }).from(trackedLinks).where(and(
      eq(trackedLinks.path, path), eq(trackedLinks.source, row.source), eq(trackedLinks.medium, row.medium),
      eq(trackedLinks.campaign, campaign), eq(trackedLinks.content, content),
    ));
    if (existing) throw duplicate();
    const shortCode = await freeCode(tx, wanted);
    const [link] = await tx.insert(trackedLinks).values({ ...row, shortCode }).returning().catch((error: unknown) => {
      // Two requests at once: the unique indexes decide, with the same answers.
      const index = violatedIndex(error);
      throw index === "tracked_links_short_code" ? codeTaken() : index !== undefined ? duplicate() : error;
    });
    await recordAudit(tx, actor, "link.created", { subject: `${row.name} (${path}${linkQuery(row)}, short code ${shortCode})`, postId: postId ?? undefined });
    return link!;
  });
}

/**
 * Gives a link made before short links its code, once: a code, like the link,
 * is never changed, so a short link that is out there keeps its destination.
 */
export async function shortenLink(db: Database, id: string, shortCode: string | undefined, actor: Actor) {
  const wanted = requestedCode(shortCode);
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(trackedLinks).where(eq(trackedLinks.id, id));
    if (!current) throw new PostError(404, "link_not_found", "No such link.");
    if (current.shortCode) throw new PostError(409, "link_has_short_code", `This link has its short code already (${current.shortCode}); short codes never change.`);
    const code = await freeCode(tx, wanted);
    const [link] = await tx.update(trackedLinks).set({ shortCode: code }).where(and(eq(trackedLinks.id, id), isNull(trackedLinks.shortCode))).returning()
      .catch((error: unknown) => { throw violatedIndex(error) === "tracked_links_short_code" ? codeTaken() : error; });
    if (!link) throw new PostError(409, "link_has_short_code", "This link was given a short code just now; short codes never change.");
    await recordAudit(tx, actor, "link.shortened", { subject: `${link.name} (${link.path}${linkQuery(link)}, short code ${code})`, postId: link.postId ?? undefined });
    return link;
  });
}

/**
 * Where a short link leads (PRD: short links): the website's address, the
 * link's stored path and its tags. Nothing from the request goes into it, so
 * the short host can never send anyone off the website. Archived links still
 * lead there; an unknown or malformed code gets undefined.
 */
export async function shortLinkTarget(db: Database, code: string, siteUrl: string) {
  if (!shortCodePattern.test(code)) return undefined;
  const [link] = await db.select().from(trackedLinks).where(eq(trackedLinks.shortCode, code));
  return link ? `${new URL(link.path, siteUrl)}${linkQuery(link)}` : undefined;
}

/** Archives a link: it stays in the numbers, but is no longer offered. */
export async function archiveLink(db: Database, id: string, actor: Actor) {
  return db.transaction(async (tx) => {
    const [link] = await tx.update(trackedLinks).set({ archivedAt: new Date() })
      .where(and(eq(trackedLinks.id, id), isNull(trackedLinks.archivedAt))).returning();
    if (!link) throw new PostError(404, "link_not_found", "No such link, or it is archived already.");
    await recordAudit(tx, actor, "link.archived", { subject: `${link.name} (${link.path}${linkQuery(link)})`, postId: link.postId ?? undefined });
    return link;
  });
}
