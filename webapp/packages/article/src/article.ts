// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The clemii article contract: parses one Markdown article, validates it and
// renders it to HTML. Pure: images and the surrounding site arrive through the
// context, so the static blog build and the CMS share one implementation.
import { createHash } from "node:crypto";
import sharp from "sharp";
import rehypeSlug from "rehype-slug";
import rehypeStringify from "rehype-stringify";
import remarkRehype, { defaultHandlers } from "remark-rehype";
import { unified } from "unified";
import type { BlogAuthorId } from "./authors.ts";
import { chartLanguage, parseChart, renderChart, type Chart } from "./chart.ts";
import { codeHighlighter, codeLanguage, highlightCode } from "./highlight.ts";
import { faqHeadings, isLink, isTldr, parseMarkdown, sitePathOf, sourcesHeadings, tldrMarker, tldrTitles, type MdNode } from "./markdown.ts";
import { blogPath, blogPolicyPages, blogPolicySlugs, type BlogClusterId, type BlogLanguage, type BlogPolicyPage } from "./taxonomy.ts";
import type { FrontMatter, ParsedArticle } from "./file.ts";

export * from "./file.ts";

export type TocEntry = { id: string; text: string };

/** How validation names a trust page whose slug an article tried to take. */
const policyNames: Record<BlogPolicyPage, string> = { editorial: "the editorial policy", howWeCompare: "the How we compare page" };

/**
 * The version of the cover design: a digest of the website's cover template and renderer
 * (apps/web/scripts/blog/cover-template.html and render-covers.ts). It names every cover file, so the
 * website and the CMS address the same image. apps/web/scripts/blog/cover-design.test.ts checks it
 * against those files: changing either fails until this is updated.
 */
export const coverDesign = "14250e864edf0cf2";

/**
 * The cover of an article: its title image when it has one, else rendered from
 * cover-template.html. The hash covers the image's bytes, or the design and every
 * value shown, so changes produce new file names.
 */
export type BlogCoverPlan = {
  hash: string;
  lang: BlogLanguage;
  title: string;
  /** The title image's original, passed through from ArticleContext.loadImage; absent for a drawn cover. */
  source?: string;
  /** The 1200x630 PNG for link previews. */
  path: string;
  /** The same artwork as an 800px WebP for article cards. */
  cardPath: string;
};

/**
 * Where the website serves an article's cover, from its slug, language and heading,
 * or from its title image (the SHA-256 of the image's bytes, as the CMS stores it).
 */
export function coverPlan(slug: string, lang: BlogLanguage, title: string, image?: { sha256: string; source: string }): BlogCoverPlan {
  const hash = image ? image.sha256.slice(0, 10) : createHash("sha256").update(JSON.stringify([coverDesign, lang, title])).digest("hex").slice(0, 10);
  const base = `/blog/covers/${slug}-${hash}`;
  return { hash, lang, title, ...(image ? { source: image.source } : {}), path: `${base}-social.png`, cardPath: `${base}-card.webp` };
}

/** The title image's shape: Open Graph's 1200x630, which Google Search and Discover crop as they need. */
export const titleImageSize = { width: 1200, height: 630 } as const;

/** The title image shown above the article, as responsive WebP. */
export type BlogTitleImage = { src: string; srcset: string; sizes: string; width: number; height: number; alt: string };

/** One responsive rendition the generator writes to public/. */
export type BlogImageOutput = { source: string; path: string; width: number };

// Article images render at most 740 CSS px wide (the article column); 680 px covers
// most screens at 1x, the second size serves 2x screens.
const imageWidths = [680, 1360];
const imageSizes = "(min-width: 788px) 740px, calc(100vw - 40px)";
const imagePath = /^media\/([a-z0-9-]+)\/([a-z0-9-]+)\.(png|jpe?g|webp)$/;

export type BlogPost = {
  slug: string;
  lang: BlogLanguage;
  path: string;
  title: string;
  description: string;
  heading: string;
  type: FrontMatter["type"];
  cluster: BlogClusterId;
  author: BlogAuthorId;
  published: string;
  updated: string;
  imageAlt: string;
  /** The title image above the article; absent when the article has none. */
  titleImage?: BlogTitleImage;
  readingMinutes: number;
  toc: TocEntry[];
  html: string;
  /** Internal only: used for duplicate checks, never rendered. */
  keyword: string;
  /** Internal only: image renditions the generator must write. */
  images: BlogImageOutput[];
  cover: BlogCoverPlan;
};

const copyLabels: Record<BlogLanguage, { label: string; text: string; copied: string }> = {
  en: { label: "Copy code", text: "Copy", copied: "Copied" },
  de: { label: "Code kopieren", text: "Kopieren", copied: "Kopiert" },
};

/**
 * Wraps every code block with a copy button (the article page handles the click) and,
 * for a language the blog highlights, its name beside it. Both sit outside the pre,
 * so the copy button copies only the code.
 */
function addCopyButtons(node: HastNode, lang: BlogLanguage) {
  node.children = node.children?.map((child) => {
    if (child.type !== "element" || child.tagName !== "pre") { addCopyButtons(child, lang); return child; }
    const fence = (child.children?.[0]?.properties?.className as string[] | undefined)?.find((name) => name.startsWith("language-"));
    const language = codeLanguage(fence?.slice("language-".length));
    return {
      type: "element", tagName: "div", properties: { className: ["blog-code"] }, children: [
        ...(language ? [{ type: "element", tagName: "span", properties: { className: ["blog-code-lang"] }, children: [{ type: "text", value: language.label }] }] : []),
        child, {
        type: "element", tagName: "button", properties: { type: "button", className: ["blog-code-copy"], ariaLabel: copyLabels[lang].label, dataCopiedLabel: copyLabels[lang].copied },
        children: [{ type: "text", value: copyLabels[lang].text }],
      }],
    };
  });
}

// Mirrors the hush-seo skill profile (section 4). Matched case-insensitively.
const bannedPhrases: Record<BlogLanguage, string[]> = {
  en: ["revolutionary", "game-changer", "game changer", "100% offline", "completely private",
    "no data ever leaves your mac", "supercharge", "seamless", "in today's fast-paced world",
    "free forever", "gdpr certified", "hipaa compliant"],
  de: ["revolutionär", "bahnbrechend", "100 % offline", "100% offline", "absolut sicher",
    "dsgvo-zertifiziert", "dsgvo zertifiziert"],
};

type HastNode = { type: string; tagName?: string; properties?: Record<string, unknown>; value?: string; children?: HastNode[] };

type ArticleImage = { url: string; alt: string; title?: string; width: number; height: number; sha256: string; source: string; renditions: BlogImageOutput[] };

/** Validates an article image and plans its WebP renditions. */
async function planImage(context: ArticleContext, slug: string, node: MdNode, problems: string[]): Promise<ArticleImage | undefined> {
  const url = node.url ?? "";
  const match = imagePath.exec(url);
  if (!match) { problems.push(`image "${url}" must be media/${slug}/<name>.png|jpg|webp`); return; }
  if (match[1] !== slug) { problems.push(`image "${url}" must live in media/${slug}/`); return; }
  const alt = (node.alt ?? "").trim();
  if (alt.length < 10 || alt.length > 160) problems.push(`image "${url}" needs alt text of 10 to 160 characters`);
  const file = await context.loadImage(url);
  if (!file) { problems.push(`image "${url}" does not exist`); return; }
  const { width, height } = await sharp(file.bytes).metadata();
  if (!width || !height) { problems.push(`image "${url}" cannot be read`); return; }
  if (width < imageWidths[0]!) problems.push(`image "${url}" is ${width}px wide; provide at least ${imageWidths[0]}px`);
  // Content-hashed names: a changed image gets new URLs, so caches never serve a stale one.
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  const hash = sha256.slice(0, 10);
  const renditions = [...new Set(imageWidths.map((target) => Math.min(target, width)))].map((target) => ({
    source: file.source, width: target, path: `/blog/media/${slug}-${match[2]}-${hash}-${target}.webp`,
  }));
  return { url, alt, title: node.title ?? undefined, width, height, sha256, source: file.source, renditions };
}

/** A chart's title as typed, to name it in problems even when its JSON breaks the schema. */
function chartTitleOf(source: string) {
  try {
    const title = (JSON.parse(source) as { title?: unknown } | null)?.title;
    return typeof title === "string" ? title : "";
  } catch {
    return "";
  }
}

function walk<T extends { children?: T[] }>(node: T, visit: (node: T) => void) {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

function text(node: MdNode | HastNode): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value ?? "";
  return (node.children ?? []).map((child) => text(child as MdNode)).join("");
}

function isAllowedUrl(url: string) {
  if (url.startsWith("#")) return true;
  if (url.startsWith("/") && !url.startsWith("//")) return true;
  return /^(https:|mailto:)/i.test(url);
}

/** What an article needs from the site around it. */
export type ArticleContext = {
  /** Site paths the article may link to: pages, published articles, indexes, authors. */
  knownPaths: ReadonlySet<string>;
  /**
   * Articles that exist but are not live yet (the CMS's drafts and scheduled posts). A link
   * to one is not a problem but a pending link: the caller decides whether it is live in time.
   */
  pendingPaths?: ReadonlySet<string>;
  /**
   * Former addresses of live articles (old path to current path), which redirect there
   * (301). A link to one is known and is rendered to the current address, so readers and
   * crawlers never take the redirect.
   */
  movedPaths?: ReadonlyMap<string, string>;
  /**
   * Addresses of articles taken off the site (unpublished in the CMS) that live articles
   * still link to: such a link is rendered as its text, without a link, so the site never
   * links to a missing page. Any other unknown path stays a problem.
   */
  unlinkedPaths?: ReadonlySet<string>;
  /** Reads an image referenced as media/<slug>/<file>; `source` is passed through to the rendition. */
  loadImage(url: string): Promise<{ bytes: Uint8Array; source: string } | undefined>;
};

/**
 * Checks one article against the contract and renders it. Rules that need the
 * other articles (duplicate slugs and keywords) belong to the caller.
 *
 * The article renders even when it has problems, so an editor can preview a
 * draft as it is (as Ghost does); whatever goes live must have none, and no
 * pending links the caller has not checked.
 */
export async function renderArticle({ front, body }: ParsedArticle, context: ArticleContext)
  : Promise<{ post: BlogPost; problems: string[]; pendingLinks: string[] }> {
  const lang = front.lang;
  const problems: string[] = [];
  const pendingLinks = new Set<string>();
  const tree = parseMarkdown(body);
  const knownPaths = context.knownPaths;

  const policy = blogPolicyPages.find((page) => blogPolicySlugs[page][lang] === front.slug);
  if (policy) problems.push(`slug "${front.slug}" is reserved for ${policyNames[policy]}`);
  const headings: Array<{ depth: number; text: string }> = [];
  const imageNodes: MdNode[] = [];
  const charts = new Map<MdNode, Chart>();
  let chartCount = 0;
  let chartWords = 0;
  let tldrCount = 0;
  const unlinked = new Set<MdNode>();
  walk(tree, (node) => {
    if (node.type === "code" && node.lang === chartLanguage) {
      const parsed = parseChart(node.value ?? "");
      chartWords += (node.value ?? "").split(/\s+/).filter(Boolean).length;
      const title = chartTitleOf(node.value ?? "").replace(/^(.{40}).+$/, "$1...");
      const name = `chart ${++chartCount}${title ? ` ("${title}")` : ""}`;
      if (node.meta) problems.push(`${name}: write only "${chartLanguage}" after the opening fence`);
      if (parsed.chart) charts.set(node, parsed.chart);
      else problems.push(...parsed.problems.map((problem) => `${name}: ${problem}`));
    }
    if (node.type === "blockquote" && isTldr(node)) {
      tldrCount++;
      if (headings.some((heading) => heading.depth === 2)) problems.push(`the ${tldrMarker} summary must come before the first section`);
    }
    if (node.type === "image") imageNodes.push(node);
    if (node.type === "paragraph" && node.children?.some((child) => child.type === "image")
      && (node.children.length !== 1)) problems.push("an image must stand alone in its own paragraph");
    if (node.type === "heading") headings.push({ depth: node.depth!, text: text(node) });
    if (isLink(node)) {
      const url = node.url ?? "";
      const path = sitePathOf(url);
      if (!isAllowedUrl(url)) problems.push(`link "${url}" must be https:, mailto:, a site path or #anchor`);
      else if (path) {
        const otherLanguage = lang === "en" ? path.startsWith("/de/blog") : path.startsWith("/blog");
        if (otherLanguage) problems.push(`internal link ${url} points to the other language's blog`);
        else if (context.pendingPaths?.has(path) && !knownPaths.has(path)) pendingLinks.add(path);
        else if (!knownPaths.has(path) && context.movedPaths?.has(path)) node.url = context.movedPaths.get(path)! + url.slice(url.search(/[?#]|$/));
        else if (!knownPaths.has(path) && context.unlinkedPaths?.has(path)) unlinked.add(node);
        else if (!knownPaths.has(path)) problems.push(`internal link ${url} does not resolve to a published page`);
      }
    }
    if (node.type === "html") problems.push("raw HTML is not allowed in articles");
  });

  // A link to an article taken off the site keeps its words and loses its link.
  if (unlinked.size) walk(tree, (node) => {
    if (node.children?.some((child) => unlinked.has(child))) node.children = node.children.flatMap((child) => (unlinked.has(child) ? child.children ?? [] : [child]));
  });

  if (tldrCount > 1) problems.push(`only one ${tldrMarker} summary is allowed`);
  const h1 = headings.filter((heading) => heading.depth === 1);
  if (h1.length !== 1) problems.push(`must contain exactly one H1, found ${h1.length}`);
  if (headings[0] && headings[0].depth !== 1) problems.push("the first heading must be the H1");
  for (let index = 1; index < headings.length; index++) {
    if (headings[index]!.depth > headings[index - 1]!.depth + 1) {
      problems.push(`heading "${headings[index]!.text}" skips a level`);
    }
  }
  if (!headings.some((heading) => heading.depth === 2 && heading.text.trim() === faqHeadings[lang])) {
    problems.push(`missing the "## ${faqHeadings[lang]}" section`);
  }
  const prose = `${front.title}\n${front.description}\n${body}`;
  if (prose.includes("\u2014")) problems.push("contains an em dash; use commas or periods");
  const lower = prose.toLowerCase();
  for (const phrase of bannedPhrases[lang]) {
    if (lower.includes(phrase)) problems.push(`contains the banned phrase "${phrase}"`);
  }

  const images = new Map<string, ArticleImage>();
  for (const node of imageNodes) {
    const image = await planImage(context, front.slug, node, problems);
    if (image) images.set(image.url, image);
  }
  // The title image: one of the article's own images, in Open Graph's shape, as the
  // link preview, the card and the picture above the article all show it.
  let titleImage: ArticleImage | undefined;
  if (front.image !== undefined) {
    titleImage = await planImage(context, front.slug, { type: "image", url: front.image, alt: front.imageAlt }, problems);
    const ratio = titleImageSize.width / titleImageSize.height;
    if (titleImage && (titleImage.width < titleImageSize.width || Math.abs(titleImage.width / titleImage.height - ratio) > 0.02)) {
      problems.push(`image "${front.image}" is ${titleImage.width}x${titleImage.height}; a title image is ${titleImageSize.width}x${titleImageSize.height} or larger in that shape`);
    }
  }

  let chartIds = 0;
  const highlighter = await codeHighlighter();
  const hast = await unified()
    // A valid chart becomes its exhibit; an invalid one stays a code block, so a preview shows what to fix.
    // Other code is highlighted when the blog knows its language, else it stays plain.
    .use(remarkRehype, { handlers: { code: (state, node) => {
      const chart = charts.get(node as MdNode);
      if (chart) return renderChart(chart, lang, `blog-chart-${++chartIds}`) as never;
      const pre = defaultHandlers.code(state, node) as unknown as HastNode;
      const code = pre.children?.[0];
      // The block's exact text as remark-rehype wrote it, its closing newline included.
      const source = code?.children?.length === 1 ? code.children[0]!.value : undefined;
      const tokens = source === undefined || node.lang === chartLanguage ? undefined : highlightCode(highlighter, source, node.lang);
      if (code && tokens) code.children = tokens;
      return pre as never;
    } } })
    .use(rehypeSlug)
    .run(tree as never) as unknown as HastNode;
  addCopyButtons(hast, lang);
  // The page renders the H1 in its own header with the byline, so remove it
  // from the body to keep exactly one H1 on the page.
  let heading = "";
  const toc: TocEntry[] = [];
  hast.children = (hast.children ?? []).filter((node) => {
    if (node.type === "element" && node.tagName === "h1") {
      heading = text(node);
      return false;
    }
    return true;
  });
  let figures = 0;
  let sections = 0;
  walk(hast, (node) => {
    if (node.type === "element" && node.tagName === "h2") sections++;
    if (node.type === "element" && node.tagName === "h2" && node.properties?.id) {
      toc.push({ id: String(node.properties.id), text: text(node) });
      if ([faqHeadings[lang], sourcesHeadings[lang]].includes(text(node).trim())) node.properties.className = ["blog-appendix"];
    }
    if (node.type === "element" && node.tagName === "blockquote" && isTldr(node as never)) {
      const first = node.children!.find((child) => child.tagName === "p")!;
      const marker = first.children![0]!;
      marker.value = marker.value!.replace(tldrMarker, "").replace(/^\s+/, "");
      if (!marker.value && first.children!.length === 1) node.children = node.children!.filter((child) => child !== first);
      node.tagName = "aside";
      node.properties = { className: ["blog-tldr"], ariaLabel: tldrTitles[lang] };
      node.children = [{ type: "element", tagName: "p", properties: { className: ["blog-tldr-title"] }, children: [{ type: "text", value: tldrTitles[lang] }] }, ...node.children!];
    }
    // A paragraph holding only an image becomes a figure with responsive WebP sources.
    const only = node.children?.length === 1 ? node.children[0] : undefined;
    if (node.type === "element" && node.tagName === "p" && only?.tagName === "img") {
      const image = images.get(String(only.properties?.src));
      if (!image) return;
      // Unless the title image above the article is.
      const leadImage = !titleImage && figures++ === 0 && sections === 0;
      const first = image.renditions[0]!;
      const img: HastNode = {
        type: "element", tagName: "img", children: [], properties: {
          src: first.path,
          srcSet: image.renditions.map((rendition) => `${rendition.path} ${rendition.width}w`).join(", "),
          sizes: imageSizes,
          width: first.width,
          height: Math.round(image.height * first.width / image.width),
          alt: image.alt,
          // An image before the first section is likely on the first screen, where it can be
          // the page's largest paint: it loads at once and first, and it is the only one
          // (web.dev: never lazy-load the LCP image). Every other image waits until scrolled near.
          ...(leadImage ? { fetchPriority: "high" } : { loading: "lazy" }),
          decoding: "async",
        },
      };
      node.tagName = "figure";
      node.properties = {};
      // The picture itself opens the full size: the article page shows it over the article
      // (the reader stays on the page); without JavaScript the link opens the file.
      const full: HastNode = {
        type: "element", tagName: "a", properties: {
          className: ["blog-image-full"], href: image.renditions.at(-1)!.path,
          ariaLabel: lang === "de" ? `Bild in voller Größe öffnen: ${image.alt}` : `Open full-size image: ${image.alt}`,
        }, children: [img],
      };
      node.children = [full, ...(image.title ? [{
        type: "element", tagName: "figcaption", properties: {}, children: [{ type: "text", value: image.title } as HastNode],
      } as HastNode] : [])];
    }
  });
  const html = unified().use(rehypeStringify).stringify(hast as never);
  // A chart's JSON is not reading.
  const words = body.split(/\s+/).filter(Boolean).length - chartWords;

  const post: BlogPost = {
    slug: front.slug,
    lang,
    path: blogPath(lang, front.slug),
    title: front.title,
    description: front.description,
    heading,
    type: front.type,
    cluster: front.cluster,
    author: front.author,
    published: front.published,
    updated: front.updated,
    imageAlt: front.imageAlt,
    ...(titleImage ? { titleImage: {
      src: titleImage.renditions[0]!.path, srcset: titleImage.renditions.map((rendition) => `${rendition.path} ${rendition.width}w`).join(", "),
      sizes: imageSizes, width: titleImage.width, height: titleImage.height, alt: front.imageAlt,
    } } : {}),
    readingMinutes: Math.max(1, Math.round(words / 220)),
    toc,
    html,
    keyword: front.keyword,
    images: [...images.values(), ...(titleImage ? [titleImage] : [])].flatMap((image) => image.renditions),
    cover: coverPlan(front.slug, lang, heading, titleImage),
  };
  return { post, problems, pendingLinks: [...pendingLinks] };
}
