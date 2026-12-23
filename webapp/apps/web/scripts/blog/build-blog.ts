// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Builds the static blog from a content directory: reads every Markdown article,
// applies the rules that span articles (unique slugs and keywords, links between
// them) and leaves each article's contract and rendering to @clemii/article. Pure
// apart from reading the content directory, so it can be tested against
// fixtures. The writer lives in generate-blog.ts.
import { readdir, readFile } from "node:fs/promises";
import { z } from "zod";
import { join } from "node:path";
import { parseArticle, renderArticle, type ArticleContext, type BlogPost, type ParsedArticle } from "@clemii/article";
import { authorPath } from "@clemii/article/authors";
import { blogLanguages, blogPath, blogPolicyPages, blogPolicyPath } from "@clemii/article/taxonomy";

export const coverTemplatePath = join(import.meta.dir, "cover-template.html");

/** A former address of an article and the address it moved to, answered with a 301. */
export type BlogRedirect = { from: string; to: string };
export type BuildResult = { posts: BlogPost[]; errors: string[]; redirects: BlogRedirect[] };

const linksSchema = z.object({
  redirects: z.array(z.object({ from: z.string(), to: z.string() })),
  unlinked: z.array(z.string()),
});

/**
 * links.json, written by pull-cms.ts from the CMS export: former addresses of
 * articles (links to them lead to the current address, which the server
 * redirects to) and addresses of articles taken off the site (links to them
 * show as plain text). Absent for content from the repository.
 */
async function readLinks(contentDir: string) {
  const source = await readFile(join(contentDir, "links.json"), "utf8").catch(() => null);
  return source === null ? { redirects: [], unlinked: [] } : linksSchema.parse(JSON.parse(source));
}

/**
 * @param contentDir directory with one subdirectory per language (en, de)
 * @param staticPaths existing non-blog site paths that articles may link to
 */
export async function buildBlog(contentDir: string, staticPaths: Iterable<string>): Promise<BuildResult> {
  const errors: string[] = [];
  const parsed: Array<{ file: string; article: ParsedArticle }> = [];

  for (const lang of blogLanguages) {
    let files: string[] = [];
    try {
      files = (await readdir(join(contentDir, lang))).filter((file) => file.endsWith(".md")).sort();
    } catch {
      continue;
    }
    for (const file of files) {
      const where = `${lang}/${file}`;
      let source: string;
      try {
        source = await readFile(join(contentDir, lang, file), "utf8");
      } catch (error) {
        errors.push(`${where}: cannot read (${(error as Error).message})`);
        continue;
      }
      const { article, problems } = parseArticle(source);
      if (!article) {
        errors.push(...problems.map((problem) => `${where}: ${problem}`));
        continue;
      }
      const { front } = article;
      if (front.lang !== lang) errors.push(`${where}: lang "${front.lang}" does not match its folder "${lang}"`);
      if (file !== `${front.slug}.md`) errors.push(`${where}: file name must be ${front.slug}.md`);
      if (front.draft) continue;
      parsed.push({ file: where, article });
    }
  }

  // Paths each language may link to: its own published articles and index,
  // plus the existing site pages.
  const knownPaths = new Set(staticPaths);
  for (const { article: { front } } of parsed) {
    knownPaths.add(blogPath(front.lang, front.slug));
    knownPaths.add(blogPath(front.lang));
    knownPaths.add(authorPath(front.lang, front.author));
    for (const page of blogPolicyPages) knownPaths.add(blogPolicyPath(page, front.lang));
  }

  const links = await readLinks(contentDir);
  const redirects: BlogRedirect[] = [];
  for (const redirect of links.redirects) {
    if (knownPaths.has(redirect.from)) errors.push(`links.json: ${redirect.from} redirects, but a page lives there`);
    else if (!parsed.some(({ article: { front } }) => blogPath(front.lang, front.slug) === redirect.to)) errors.push(`links.json: ${redirect.from} redirects to ${redirect.to}, which is no published article`);
    else redirects.push(redirect);
  }
  const movedPaths = new Map(redirects.map((redirect) => [redirect.from, redirect.to]));
  const unlinkedPaths = new Set(links.unlinked);

  const keywords = new Map<string, string>();
  const slugs = new Map<string, string>();
  const posts: BlogPost[] = [];

  for (const { file, article } of parsed) {
    const { front } = article;
    const problems: string[] = [];
    const slugKey = `${front.lang}:${front.slug}`;
    if (slugs.has(slugKey)) problems.push(`slug already used by ${slugs.get(slugKey)}`);
    slugs.set(slugKey, file);
    const keywordKey = `${front.lang}:${front.keyword.toLowerCase().trim()}`;
    if (keywords.has(keywordKey)) problems.push(`keyword "${front.keyword}" already targeted by ${keywords.get(keywordKey)}`);
    keywords.set(keywordKey, file);

    const context: ArticleContext = {
      knownPaths,
      movedPaths,
      unlinkedPaths,
      async loadImage(url) {
        const source = join(contentDir, front.lang, url);
        try { return { bytes: await readFile(source), source }; } catch { return undefined; }
      },
    };
    const rendered = await renderArticle(article, context);
    problems.push(...rendered.problems);
    if (problems.length || !rendered.post) {
      errors.push(...problems.map((problem) => `${file}: ${problem}`));
      continue;
    }
    posts.push(rendered.post);
  }

  posts.sort((a, b) => b.published.localeCompare(a.published) || a.slug.localeCompare(b.slug));
  return { posts, errors, redirects: redirects.sort((a, b) => a.from.localeCompare(b.from)) };
}
