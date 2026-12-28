// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026 Clemens Kressmann
import type { AboutPage, BlogPosting, BreadcrumbList, Person, ProfilePage } from "schema-dts";
import { blogCopy } from "./blog.ts";
import { authorPath, blogAuthors, type BlogAuthorId } from "@clemii/article/authors";
import { communityLinks, landingPaths, micTestPaths, organizationData, recordingsPaths, siteOrigin, sitePages, softwareDescription, verifiedMessagesPaths, websiteData, type PageMetadata } from "./site.ts";
import { audioToTextPaths } from "./transcription.ts";

const escapeHTML = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The author as one schema.org Person, identified by their profile page. */
function personData(id: BlogAuthorId, language: "en" | "de") {
  const author = blogAuthors[id];
  const url = `${siteOrigin}${authorPath(language, id)}`;
  return {
    "@type": "Person", "@id": `${url}#person`, name: author.name, url,
    description: author.bio[language], jobTitle: author.role[language],
    ...("image" in author ? { image: `${siteOrigin}${author.image}` } : {}),
    sameAs: author.sameAs.map((profile) => profile.url),
  } satisfies Person;
}

/**
 * The author for a page outside the blog: identified by their profile page in the page's language,
 * or in English, whichever exists (profile pages exist only where the blog has articles).
 */
function founderData(id: BlogAuthorId, language: "en" | "de") {
  const profile = ([language, "en"] as const).find((candidate) => sitePages[authorPath(candidate, id)]);
  if (profile) return { ...personData(id, profile), description: blogAuthors[id].bio[language], jobTitle: blogAuthors[id].role[language] };
  const author = blogAuthors[id];
  return {
    "@type": "Person", name: author.name, description: author.bio[language], jobTitle: author.role[language],
    ...("image" in author ? { image: `${siteOrigin}${author.image}` } : {}),
    sameAs: author.sameAs.map((link) => link.url),
  } satisfies Person;
}


/** Only trusted public catalogue entries belong here, never proof contents. */
export function renderPageHead(page: PageMetadata): string {
  const title = escapeHTML(page.title);
  const description = escapeHTML(page.description);
  const canonical = escapeHTML(`${siteOrigin}${page.canonicalPath}`);
  const article = page.article;
  const verified = Object.values<string>(verifiedMessagesPaths).includes(page.canonicalPath);
  const social = page.socialImage;
  const image = `${siteOrigin}${article ? article.image : social ? social.path : `/social/${!verified ? "clemii" : page.language === "de" ? "verified-messages-de" : "verified-messages"}.png`}`;
  const imageAlt = article ? article.imageAlt : social ? social.alt : verified
    ? page.language === "de"
      ? "Gib deinen Worten ihre Geschichte. Eine clemii-Beispielnachricht mit signiertem Aufnahme- und Bearbeitungsverlauf."
      : "Give your words their story back. A clemii message mock-up with signed capture and edit history."
    : page.language === "de"
      ? "Die Sprachebene für den Mac. Das clemii HUD hört zu, mit Wellenform neben einer Beispielnachricht."
      : "The voice layer for your Mac. The clemii listening HUD with a waveform beside an example message.";
  // Dates are day-precise in the source; publish them as UTC midnight.
  const isoDate = (date: string) => `${date}T00:00:00Z`;
  const articleData = article && {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: article.heading,
    description: page.description,
    inLanguage: page.language,
    mainEntityOfPage: `${siteOrigin}${page.canonicalPath}`,
    url: `${siteOrigin}${page.canonicalPath}`,
    image: [image],
    datePublished: isoDate(article.published),
    dateModified: isoDate(article.modified),
    author: personData(article.author, page.language),
    publisher: organizationData,
  } satisfies BlogPosting & { "@context": string };
  // Articles and author pages sit under the blog: Home > Blog > page.
  const blog = blogCopy[page.language];
  const breadcrumbData = (article || page.profile) && {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "clemii", item: `${siteOrigin}/` },
      { "@type": "ListItem", position: 2, name: blog.heading, item: `${siteOrigin}${blog.indexPath}` },
      { "@type": "ListItem", position: 3, name: article ? article.heading : blogAuthors[page.profile!.author].name },
    ],
  } satisfies BreadcrumbList & { "@context": string };
  const profileData = page.profile && {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    url: `${siteOrigin}${page.canonicalPath}`,
    inLanguage: page.language,
    dateModified: page.modified && isoDate(page.modified),
    mainEntity: personData(page.profile.author, page.language),
  } satisfies ProfilePage & { "@context": string };
  // The about page describes the publisher, who made it and where else it lives.
  const aboutData = page.about && {
    "@context": "https://schema.org",
    "@type": "AboutPage",
    url: `${siteOrigin}${page.canonicalPath}`,
    name: page.title,
    description: page.description,
    inLanguage: page.language,
    isPartOf: { "@id": websiteData["@id"] },
    mainEntity: {
      ...organizationData,
      founder: founderData(page.about.founder, page.language),
      sameAs: [...organizationData.sameAs, communityLinks.discord],
    },
  } satisfies AboutPage & { "@context": string };
  // The home page names the site and its publisher for search engines.
  const homeData = page.canonicalPath === "/" && page.indexable
    ? [websiteData, { "@context": "https://schema.org", ...organizationData }]
    : [];
  return [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}">`,
    // Large image previews in Search and Discover (Google: max-image-preview:large).
    `<meta name="robots" content="${page.indexable ? "index, follow, max-image-preview:large" : "noindex, nofollow"}">`,
    ...(page.indexable || page.canonicalPath !== "/" ? [`<link rel="canonical" href="${canonical}">`] : []),
    `<meta property="og:type" content="${article ? "article" : page.profile ? "profile" : "website"}">`,
    ...(article ? [
      `<meta property="article:published_time" content="${isoDate(article.published)}">`,
      `<meta property="article:modified_time" content="${isoDate(article.modified)}">`,
      `<meta property="article:author" content="${siteOrigin}${authorPath(page.language, article.author)}">`,
    ] : []),
    `<meta property="og:site_name" content="clemii">`,
    `<meta property="og:title" content="${title}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:url" content="${canonical}">`,
    `<meta property="og:locale" content="${page.language === "de" ? "de_DE" : "en_US"}">`,
    `<meta property="og:image" content="${image}">`,
    `<meta property="og:image:type" content="${!article && social ? "image/jpeg" : "image/png"}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${escapeHTML(imageAlt)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${title}">`,
    `<meta name="twitter:description" content="${description}">`,
    `<meta name="twitter:image" content="${image}">`,
    `<meta name="twitter:image:alt" content="${escapeHTML(imageAlt)}">`,
    ...(page.indexable ? ['<link rel="describedby" href="/llms.txt" type="text/plain">'] : []),
    ...(page.alternatePaths ? Object.entries({ ...page.alternatePaths, "x-default": page.alternatePaths.en }).map(([lang, path]) => `<link rel="alternate" hreflang="${lang}" href="${siteOrigin}${path}">`) : []),
    ...(landingPaths.includes(page.canonicalPath) && page.indexable ? [`<script type="application/ld+json">${JSON.stringify(softwareDescription(page)).replaceAll("<", "\\u003c")}</script>`] : []),
    // Language choice (public/language.js): async, so it never blocks the first paint.
    ...(page.alternatePaths ? ['<script src="/language.js" async></script>'] : []),
    // Whether the note about the Mac app was closed (public/mac-bar.js): before the first paint, so it never flashes.
    ...([...Object.values<string>(audioToTextPaths), ...Object.values<string>(recordingsPaths), ...Object.values<string>(micTestPaths)].includes(page.canonicalPath) ? ['<script src="/mac-bar.js"></script>'] : []),
    ...[...homeData, articleData, profileData, breadcrumbData, aboutData].filter(Boolean).map((data) => `<script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>`),
  ].join("\n");
}
