// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { frontMatterFields } from "@clemii/article";
import { blogAuthorIds } from "@clemii/article/authors";
import { blogClusterIds } from "@clemii/article/taxonomy";
import { z } from "@hono/zod-openapi";

/**
 * What an author or agent writes. Dates and status are not fields: the CMS
 * sets them through draft, schedule, publish and unpublish.
 *
 * A draft is work in progress, so its texts may be empty or of any length. The
 * article contract (@clemii/article) applies when a post is scheduled or
 * published and to every change while it is live (posts/contract.ts).
 */
export const postFields = frontMatterFields.pick({ lang: true, slug: true, type: true, cluster: true, author: true }).extend({
  title: z.string(),
  description: z.string(),
  keyword: z.string(),
  secondaryKeywords: z.array(z.string().min(1)).max(8),
  imageAlt: z.string(),
  /** media/<slug>/<name> of one of the post's own images, shown above the article and as its preview; empty for none. */
  image: z.string(),
  markdown: z.string(),
});
export type PostFields = z.infer<typeof postFields>;

export const postPatch = postFields.partial();
export type PostPatch = z.infer<typeof postPatch>;

/** What a new draft starts with where the request leaves a field out; its slug comes from its heading (posts/slug.ts). */
export const draftDefaults: Omit<PostFields, "slug"> = {
  lang: "en", type: "how-to", cluster: blogClusterIds[0], author: blogAuthorIds[0],
  title: "", description: "", keyword: "", secondaryKeywords: [], imageAlt: "", image: "", markdown: "",
};

/** A saved version's fields: versions saved before title images had none. */
export const savedFields = (snapshot: unknown) => postFields.parse({ image: "", ...(snapshot as object) });

/** A post's fields as article front matter: a title image only when it has one. */
export function frontMatterOf<T extends { image: string }>({ image, ...fields }: T) {
  return { ...fields, ...(image ? { image } : {}) };
}

/** The fields an author or agent writes, from a post's row and its secondary keywords, as stored in revisions. */
export function editableFields(post: {
  lang: string; slug: string; title: string; description: string; keyword: string; secondaryKeywords: string[];
  type: string; cluster: string; author: string; imageAlt: string; image: string; markdown: string;
}): PostFields {
  return postFields.parse({
    lang: post.lang, slug: post.slug, title: post.title, description: post.description,
    keyword: post.keyword, secondaryKeywords: post.secondaryKeywords, type: post.type,
    cluster: post.cluster, author: post.author, imageAlt: post.imageAlt, image: post.image, markdown: post.markdown,
  });
}
