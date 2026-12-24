// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Where posts live on the website, and who links to them. A published post
// that changes its language or slug keeps its old address (db/schema.ts
// postFormerAddresses, as WordPress keeps _wp_old_slug): links to it keep
// working, rendered to the new address, and the website answers the old path
// with a 301 straight to the current one (Google: permanent redirects to the
// final URL, no chains). An address belongs to one post, so no other post takes
// a former address and an old link never leads to another article.
//
// Taking a post off the site, or moving it, would leave the live posts that
// link to it with links the website build refuses (it fails on any internal
// link that does not resolve, so every later deploy would fail). The owner is
// therefore shown those posts first (linkingPosts) and confirms; a link to a
// post taken off the site is then rendered as its words, without a link
// (site/export.ts offSitePaths), until the post is back or the link is edited.
import { linkedSitePaths } from "@clemii/article/markdown";
import { blogPath, type BlogLanguage } from "@clemii/article/taxonomy";
import { and, eq, inArray, ne, or } from "drizzle-orm";
import type { Database } from "../db/client";
import { postFormerAddresses, posts } from "../db/schema";
import { PostError } from "./errors";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Executor = Database | Transaction;

const pathOf = (post: { lang: string; slug: string }) => blogPath(post.lang as BlogLanguage, post.slug);

/** Former addresses of published posts, old path to current path: links to them are known and lead there. */
export async function movedPaths(db: Executor) {
  const rows = await db.select({ lang: postFormerAddresses.lang, slug: postFormerAddresses.slug, toLang: posts.lang, toSlug: posts.slug })
    .from(postFormerAddresses).innerJoin(posts, eq(posts.id, postFormerAddresses.postId))
    .where(eq(posts.status, "published"));
  return new Map(rows.map((row) => [pathOf(row), pathOf({ lang: row.toLang, slug: row.toSlug })]));
}

/** The addresses, current and former, of posts that are not on the website (drafts and scheduled posts). */
export async function offSitePaths(db: Executor) {
  const current = await db.select({ lang: posts.lang, slug: posts.slug }).from(posts).where(ne(posts.status, "published"));
  const former = await db.select({ lang: postFormerAddresses.lang, slug: postFormerAddresses.slug })
    .from(postFormerAddresses).innerJoin(posts, eq(posts.id, postFormerAddresses.postId)).where(ne(posts.status, "published"));
  return new Set([...current, ...former].map(pathOf));
}

export type LinkingPost = { id: string; lang: string; slug: string; title: string; status: "scheduled" | "published" };

/** The live and scheduled posts that link to this post, at its current address or a former one. */
export async function linkingPosts(db: Executor, post: { id: string; lang: string; slug: string }): Promise<LinkingPost[]> {
  const former = await db.select({ lang: postFormerAddresses.lang, slug: postFormerAddresses.slug }).from(postFormerAddresses).where(eq(postFormerAddresses.postId, post.id));
  const addresses = new Set([post, ...former].map(pathOf));
  const candidates = await db.select({ id: posts.id, lang: posts.lang, slug: posts.slug, title: posts.title, status: posts.status, markdown: posts.markdown })
    .from(posts).where(and(ne(posts.id, post.id), inArray(posts.status, ["published", "scheduled"])));
  return candidates.filter((candidate) => linkedSitePaths(candidate.markdown).some((path) => addresses.has(path)))
    .map(({ markdown: _markdown, ...candidate }) => ({ ...candidate, status: candidate.status as LinkingPost["status"] }))
    .sort((a, b) => `${a.lang}/${a.slug}`.localeCompare(`${b.lang}/${b.slug}`));
}

/**
 * Refuses (409 linked_from) taking a post off the site or moving it while live
 * or scheduled posts link to it, naming them, unless the owner confirmed with
 * `force`. Called under the post's row lock, in the transaction of the change.
 */
export async function requireNoLinks(db: Executor, post: { id: string; lang: string; slug: string }, change: "unpublish" | "move", force: boolean) {
  if (force) return;
  const linking = await linkingPosts(db, post);
  if (!linking.length) return;
  const message = change === "unpublish"
    ? "Posts link to this post. Unpublished, their links to it show as plain text until it is back; confirm with force=true."
    : "Posts link to this post. At its new address their links keep working: they lead to the new address, and the old one redirects there (301); confirm with force=true.";
  throw new PostError(409, "linked_from", message, linking.map((item) => `${item.lang}/${item.slug} (${item.status}): ${item.title.trim() || item.slug}`));
}

/** Refuses a language and slug that is another post's former address. */
export async function requireAddressFree(db: Executor, id: string | undefined, lang: string, slug: string) {
  const [taken] = await db.select({ postId: postFormerAddresses.postId }).from(postFormerAddresses)
    .where(and(eq(postFormerAddresses.lang, lang), eq(postFormerAddresses.slug, slug)));
  if (taken && taken.postId !== id) {
    throw new PostError(409, "slug_taken", "Another post was published at this address and it redirects there; pick another slug.");
  }
}

/** The former addresses among these slugs of a language, so a new post's numbered slug skips them (posts/slug.ts). */
export async function formerSlugs(db: Executor, lang: string, slugs: (slug: string) => boolean) {
  const rows = await db.select({ slug: postFormerAddresses.slug }).from(postFormerAddresses).where(eq(postFormerAddresses.lang, lang));
  return rows.map((row) => row.slug).filter(slugs);
}

/** In the transaction moving a published post: keeps its old address and frees its new one, if it had it before. */
export async function recordMove(tx: Transaction, id: string, from: { lang: string; slug: string }, to: { lang: string; slug: string }) {
  await tx.delete(postFormerAddresses).where(and(eq(postFormerAddresses.postId, id), eq(postFormerAddresses.lang, to.lang), eq(postFormerAddresses.slug, to.slug)));
  await tx.insert(postFormerAddresses).values({ lang: from.lang, slug: from.slug, postId: id }).onConflictDoNothing();
}

/** The posts, by id, that these links reach at a former address of theirs. */
export async function formerTargets(db: Executor, links: ReadonlyArray<{ lang: string; slug: string }>) {
  if (!links.length) return [];
  return db.select({ lang: postFormerAddresses.lang, slug: postFormerAddresses.slug, postId: postFormerAddresses.postId }).from(postFormerAddresses)
    .where(or(...links.map((link) => and(eq(postFormerAddresses.lang, link.lang), eq(postFormerAddresses.slug, link.slug)))));
}
