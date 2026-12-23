// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Runs the @clemii/article contract against a stored post, with the site as the
// database knows it: published articles, their authors, the blog indexes and
// the site pages articles may link to.
//
// Posts that exist but are not live yet (drafts and scheduled posts) are
// pending links: a series written together previews and is approved as a set,
// as in Ghost, where links between posts never block writing. Only going live
// needs them live: a post goes live only when every post it links to is live
// by then (publish now: already published; scheduled: published, or scheduled
// at or before it). The scheduler checks again when the post is due
// (service.ts publishDuePosts), since a linked post may be taken back meanwhile.
//
// Whatever the owner approves to go live later (linkedPlans) also counts drafts
// that have a plan as going live then: a go-live plan (service.ts approvePost),
// a proposed update to a published post (service.ts applyProposal) and a change
// set (sets/service.ts). One to go live at once then waits for the posts it
// links to: a draft is scheduled for when they go live (and held by the
// scheduler until they are), an update or a set stays approved until the
// scheduler finds them live. One with a time never goes live before them. A
// link to a draft without a plan has nothing to wait for and stays a problem.
import { frontMatterSchema, renderArticle, type BlogPost, type FrontMatter } from "@clemii/article";
import { authorPath } from "@clemii/article/authors";
import { blogPath, blogPolicyPages, blogPolicyPath, linkableSitePaths, type BlogLanguage } from "@clemii/article/taxonomy";
import { and, eq, ne, sql } from "drizzle-orm";
import { loadMedia, type Cms } from "../media/service";
import { postGoLivePlans, posts } from "../db/schema";
import { movedPaths } from "./addresses";
import { frontMatterOf, type PostFields } from "./fields";

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

/** Posts going live in the same step (an import), so links between them resolve. */
export type CoPublished = ReadonlyArray<{ lang: string; slug: string; author: string }>;

/** A link to a post of the CMS that is not live yet. */
export type PendingLink = {
  link: string;
  slug: string;
  status: "draft" | "scheduled";
  /** When a scheduled post goes live; null for a draft. */
  publishedAt: Date | null;
  /** How the admin and the CLI say it. */
  message: string;
};

/** A linked post this one waits for: the time it goes live, or null when that is once the owner approves it. */
export type LinkWait = { slug: string; at: Date | null };

/** How the admin and the CLI say what an approved update or set waits for. */
export const describeWait = ({ slug, at }: LinkWait) =>
  `waits for ${slug}, ${at ? `goes live ${at.toISOString().slice(0, 16).replace("T", " ")} UTC` : "which goes live once the owner approves it"}`;

/** The waits of several posts, each linked post once, with the latest time it goes live. */
export function mergeWaits(waits: Iterable<LinkWait>) {
  const bySlug = new Map<string, LinkWait>();
  for (const wait of waits) {
    const known = bySlug.get(wait.slug);
    if (!known || (known.at && (!wait.at || wait.at > known.at))) bySlug.set(wait.slug, wait);
  }
  return [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}

/** Waits as the database stores them (db/schema.ts StoredWait), and back. */
export const storedWaits = (waits: LinkWait[]) => waits.map(({ slug, at }) => ({ slug, at: at?.toISOString() ?? null }));
export const loadedWaits = (waits: ReadonlyArray<{ slug: string; at: string | null }> | null) => (waits ?? []).map(({ slug, at }) => ({ slug, at: at ? new Date(at) : null }));

/** The site paths a post of a language may link to: the site's pages, its blog index and trust pages, and the given posts with their authors. */
export function sitePaths(lang: BlogLanguage, live: Iterable<{ slug: string; author: string }>) {
  const paths = new Set<string>([...linkableSitePaths, blogPath(lang), ...blogPolicyPages.map((page) => blogPolicyPath(page, lang))]);
  for (const post of live) {
    paths.add(blogPath(lang, post.slug));
    paths.add(authorPath(lang, post.author as Parameters<typeof authorPath>[1]));
  }
  return paths;
}

/**
 * Checks a post against the article contract and renders it, also when it has
 * problems (for the preview). Whatever goes live must have none.
 */
export async function checkPost({ db, ...cms }: Cms, id: string, fields: PostFields, publishedAt: Date, updatedAt: Date, options: {
  /** Posts going live in the same step, which count as live. */
  coPublished?: CoPublished;
  /**
   * When the post goes live: "now", or the time it is scheduled for. A pending link is then
   * a problem unless the linked post is live by that time. Without it (a preview), pending
   * links are returned as such.
   */
  liveAt?: Date | "now";
  /**
   * Going live by the owner's approval (a go-live plan, a proposed update, a change set): a
   * linked draft with a plan counts as going live at its plan's time, and going live "now"
   * waits for linked posts instead of failing (`waits`). Never for the public publish and
   * schedule, nor for the final write that puts something live, which stay strict.
   */
  linkedPlans?: boolean;
  /** The clock a planned draft's time is compared with: the scheduler's round passes the database's. */
  now?: Date;
} = {}): Promise<{ post: BlogPost; problems: string[]; pending: PendingLink[]; waits: LinkWait[] }> {
  const { markdown, ...metadata } = fields;
  const problems: string[] = [];
  const raw = {
    ...frontMatterOf(metadata), schema: ["BlogPosting"], draft: false,
    published: isoDate(publishedAt), updated: isoDate(updatedAt < publishedAt ? publishedAt : updatedAt),
  };
  const front = frontMatterSchema.safeParse(raw);
  if (!front.success) {
    problems.push(...front.error.issues.map((issue) => `front matter ${issue.path.join(".") || "(root)"}: ${issue.message}`));
  }
  const lang = fields.lang as BlogLanguage;
  const others = await db.select({
    slug: posts.slug, author: posts.author, status: posts.status, publishedAt: posts.publishedAt,
    planned: sql<boolean>`${postGoLivePlans.postId} is not null`, plannedAt: postGoLivePlans.publishAt,
  }).from(posts).leftJoin(postGoLivePlans, eq(postGoLivePlans.postId, posts.id))
    .where(and(eq(posts.lang, lang), ne(posts.id, id)));

  const [duplicate] = await db.select({ slug: posts.slug }).from(posts).where(and(
    eq(posts.lang, lang), ne(posts.status, "draft"), ne(posts.id, id),
    sql`lower(trim(${posts.keyword})) = ${fields.keyword.toLowerCase().trim()}`,
  ));
  if (duplicate) problems.push(`keyword "${fields.keyword}" already targeted by ${duplicate.slug}`);

  const live = others.filter((other) => other.status === "published");
  const coPublished = (options.coPublished ?? []).filter((other) => other.lang === lang);
  const knownPaths = sitePaths(lang, [...live, ...coPublished, fields]);
  const waiting = new Map(others.filter((other) => other.status !== "published").map((other) => [blogPath(lang, other.slug), other]));
  // The post renders even when its front matter breaks the contract: postFields already holds
  // its language, type, cluster and author to their values, which is all rendering relies on.
  const rendered = await renderArticle({ front: front.success ? front.data : raw as FrontMatter, body: markdown }, {
    knownPaths,
    pendingPaths: new Set(waiting.keys()),
    // A link to a former address of a published post is rendered to its current one (posts/addresses.ts).
    movedPaths: await movedPaths(db),
    loadImage: (url) => loadMedia({ db, ...cms }, id, fields.slug, url),
  });
  problems.push(...rendered.problems);

  const pending: PendingLink[] = [];
  const waits: LinkWait[] = [];
  const { liveAt, linkedPlans } = options;
  const now = options.now ?? new Date();
  for (const link of rendered.pendingLinks) {
    const { slug, status, publishedAt: at, planned, plannedAt } = waiting.get(link)!;
    const goesLiveAt = status === "scheduled" ? at : null;
    if (liveAt !== undefined && linkedPlans && (goesLiveAt || (status === "draft" && planned))) {
      // A planned draft goes live when the owner approves it, at its time if that is later.
      const linkedAt = goesLiveAt ?? (plannedAt && plannedAt > now ? plannedAt : null);
      if (liveAt === "now") waits.push({ slug, at: linkedAt });
      else if (linkedAt && linkedAt > liveAt) problems.push(`internal link ${link} points to ${slug}, which goes live at ${linkedAt.toISOString()}, after this post`);
    } else if (liveAt === undefined) {
      pending.push({
        link, slug, status: goesLiveAt ? "scheduled" : "draft", publishedAt: goesLiveAt,
        message: `links to ${slug}, which ${goesLiveAt ? `goes live at ${goesLiveAt.toISOString()}` : "is not live yet (a draft)"}`,
      });
    } else if (!goesLiveAt) {
      problems.push(`internal link ${link} points to ${slug}, which is not live yet (a draft); publish or schedule it first`);
    } else if (liveAt === "now" || goesLiveAt > liveAt) {
      problems.push(`internal link ${link} points to ${slug}, which goes live at ${goesLiveAt.toISOString()}, after this post`);
    }
  }
  return { post: rendered.post, problems, pending, waits: mergeWaits(waits) };
}
