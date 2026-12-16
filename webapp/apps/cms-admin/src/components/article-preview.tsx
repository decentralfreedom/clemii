// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The rendered article as clemii.com shows it, from the CMS's preview. It runs in
// a sandboxed frame that may run no scripts, so author content never executes
// on the admin's origin, which holds the session. Unlike a fully sandboxed
// frame it keeps that origin, as Ghost's preview is a page of its own site:
// the article's images then load as the admin's own (img-src 'self',
// Cross-Origin-Resource-Policy same-origin). Allowing the origin is safe only
// without allow-scripts; never add both.
//
// With `fit`, the frame takes the article's own height, as the change set's
// review stacks several articles on one page: the admin measures the frame's
// document (its own origin) and follows it as images load.
import articleCss from "@clemii/article/article.css?raw";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

type TitleImage = { src: string; srcset: string; sizes: string; width: number; height: number; alt: string };
const attribute = (value: string | number) => String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** The title image above the text, as the website renders it (apps/web BlogArticlePage). */
const titleFigure = (image?: TitleImage | null) => (image
  ? `<figure class="article-title-image"><img src="${attribute(image.src)}" srcset="${attribute(image.srcset)}" sizes="${attribute(image.sizes)}" width="${image.width}" height="${image.height}" alt="${attribute(image.alt)}"></figure>`
  : "");

const page = (heading: string, lead: string, html: string, lang: string, image?: TitleImage | null) => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<style>
:root { --color-ink: #1f201e; --color-muted: #686963; --color-soft: #a7a8a1; --font-sans: "SF Pro Text", -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif; }
* { box-sizing: border-box; }
body { margin: 0; padding: 40px 24px 80px; background: #fff; color: var(--color-ink);
  font-family: "SF Pro Text", -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif; -webkit-font-smoothing: antialiased; }
main { max-width: 740px; margin: 0 auto; }
main > .article-prose, main > .article-title-image { margin-top: 48px; }
main > .article-title-image + .article-prose { margin-top: 0; }
${articleCss}
/* The preview is not the page: a picture does not navigate the frame. */
.blog-image-full { pointer-events: none; }
</style></head><body><main><h1 class="article-title">${heading.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</h1>${lead ? `<p class="article-lead">${lead.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</p>` : ""}${titleFigure(image)}<div class="article-prose">${html}</div></main></body></html>`;

export function ArticlePreview({ heading, lead, html, lang, titleImage, className, fit = false }: {
  heading: string; lead: string; html: string; lang: "en" | "de"; titleImage?: TitleImage | null; className?: string;
  /** Takes the article's height instead of scrolling inside the frame. */
  fit?: boolean;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const observer = useRef<ResizeObserver | null>(null);
  useEffect(() => () => observer.current?.disconnect(), []);
  const measure = () => {
    const element = frame.current;
    const body = element?.contentDocument?.body;
    if (!fit || !element || !body) return;
    observer.current?.disconnect();
    const follow = () => { element.style.height = `${element.contentDocument!.documentElement.scrollHeight}px`; };
    observer.current = new ResizeObserver(follow);
    observer.current.observe(body);
    follow();
  };
  return (
    <iframe
      ref={frame} title="Preview" sandbox="allow-same-origin" srcDoc={page(heading, lead, html, lang, titleImage)} onLoad={measure}
      scrolling={fit ? "no" : undefined} className={cn("block bg-white", className)}
    />
  );
}
