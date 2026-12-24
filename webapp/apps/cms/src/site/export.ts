// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// What the website builds from: every published post as a hush-seo Markdown
// file (<lang>/<slug>.md) and the originals of the images it references
// (<lang>/media/<slug>/<name>). The website runs its existing generator over
// that directory, so pages, feeds, covers and image renditions come out as if
// the files were in the repository, and serves the revision back so the CMS
// knows when a change is live.
import { formatArticle } from "@clemii/article";
import type { Database } from "../db/client";
import { siteState } from "../db/schema";
import { listMedia } from "../media/service";
import { linkedSitePaths } from "@clemii/article/markdown";
import { blogPath, type BlogLanguage } from "@clemii/article/taxonomy";
import { movedPaths, offSitePaths } from "../posts/addresses";
import { frontMatterOf } from "../posts/fields";
import { editableFields, listPosts, type Post } from "../posts/service";

export type ExportFile = { path: string; markdown: string; media: Array<{ path: string; sha256: string; contentType: string }> };
export type SiteExport = { revision: number; files: ExportFile[]; redirects: Array<{ from: string; to: string }>; unlinked: string[] };

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** The post as the Markdown file the hush-seo skill would have written. */
export function postFile(post: Post) {
  const { markdown, ...fields } = editableFields(post);
  const published = isoDay(post.publishedAt!);
  // An edit before the publication date (a scheduled post) is not an update.
  const updated = [published, isoDay(post.updatedAt)].sort().at(-1)!;
  return formatArticle({
    front: { ...frontMatterOf(fields), published, updated, schema: ["BlogPosting"], draft: false },
    body: markdown,
  });
}

/**
 * Published posts in a stable order, with the site revision they reflect, the
 * redirects from their former addresses and the links to posts not on the
 * site, which the website renders as plain text (posts/addresses.ts). One
 * repeatable-read snapshot, so the revision and the posts always agree.
 */
export function exportSite(db: Database): Promise<SiteExport> {
  return db.transaction(async (tx) => {
    const [state] = await tx.select({ revision: siteState.revision }).from(siteState);
    const posts = (await listPosts(tx, { status: "published" }))
      .sort((a, b) => `${a.lang}/${a.slug}`.localeCompare(`${b.lang}/${b.slug}`));
    const files: ExportFile[] = [];
    for (const post of posts) {
      const media = await listMedia(tx, post.id);
      files.push({
        path: `${post.lang}/${post.slug}.md`,
        markdown: postFile(post),
        media: media.map((row) => ({ path: `${post.lang}/media/${post.slug}/${row.name}`, sha256: row.sha256, contentType: row.contentType })),
      });
    }
    // Former addresses redirect to the current one (301), never through another.
    const moved = await movedPaths(tx);
    const live = new Set(posts.map((post) => blogPath(post.lang as BlogLanguage, post.slug)));
    const redirects = [...moved].filter(([from]) => !live.has(from)).map(([from, to]) => ({ from, to })).sort((a, b) => a.from.localeCompare(b.from));
    // Links to posts not on the site show as plain text there (posts/addresses.ts).
    const offSite = await offSitePaths(tx);
    const unlinked = [...new Set(posts.flatMap((post) => linkedSitePaths(post.markdown)).filter((path) => offSite.has(path) && !live.has(path) && !moved.has(path)))].sort();
    return { revision: state!.revision, files, redirects, unlinked };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
