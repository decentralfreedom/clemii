// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026 Clemens Kressmann
import { legalConfig } from "./legal.ts";
import { releaseImagePath, releases, releasePath } from "./releases.ts";
import { editorialPolicyPath, howWeComparePath, type BlogLanguage } from "@clemii/article/taxonomy";
import { blogCopy } from "./blog.ts";
import { blogPosts } from "./blog-posts.generated.ts";
import { authorPath, blogAuthors, type BlogAuthorId } from "@clemii/article/authors";

import { siteOrigin } from "./origin.ts";
import { audioToTextPaths } from "./transcription.ts";

export { siteOrigin };
export type SiteLanguage = "en" | "de";
export type PageMetadata = {
  title: string;
  description: string;
  canonicalPath: string;
  indexable: boolean;
  language: SiteLanguage;
  alternatePaths?: { en: string; de: string };
  /** The day the page's content last changed: the sitemap's lastmod, which search engines act on. */
  modified?: string;
  /** Present for blog articles: drives og:type article and BlogPosting data. */
  article?: {
    heading: string;
    author: BlogAuthorId;
    published: string;
    modified: string;
    imageAlt: string;
    /** Site path of the 1200x630 social preview. */
    image: string;
  };
  /** Present for author pages: drives ProfilePage data. */
  profile?: { author: BlogAuthorId };
  /** The page's own 1200x630 JPEG link preview, instead of the site's. */
  socialImage?: { path: string; alt: string };
  /** Present for the about page: drives AboutPage data, with the maker as the publisher's founder. */
  about?: { founder: BlogAuthorId };
};

/** Where people meet clemii outside this site. */
export const communityLinks = {
  github: "https://github.com/decentralfreedom/clemii",
  issues: "https://github.com/decentralfreedom/clemii/issues",
  /** The Discord server, through its permanent invite. */
  discord: "https://discord.gg/8hbTnHF8yd",
} as const;

/** The about page in each language; the German address is German, as the blog's are. */
export const aboutPaths = { en: "/about", de: "/de/ueber-clemii" } as const satisfies Record<SiteLanguage, string>;

/** Verified Messages in each language; the feature keeps its name, so the German address does too. */
export const verifiedMessagesPaths = { en: "/verified-messages", de: "/de/verified-messages" } as const satisfies Record<SiteLanguage, string>;

/** The microphone test in each language, an on-device tool page. */
/** The visitor's meetings, kept in their own browser: a workspace, not a page to be found. */
export const recordingsPaths = { en: "/recordings", de: "/de/aufnahmen" } as const satisfies Record<SiteLanguage, string>;
export const micTestPaths = { en: "/mic-test", de: "/de/mikrofon-test" } as const satisfies Record<SiteLanguage, string>;

/** The free tools that run in the browser; the footer and the home page link to them. */
export const toolPaths = { microphone: micTestPaths, audio: audioToTextPaths } as const;

/**
 * When each tool page last changed for its readers. Set it with every change to a page's text
 * or function, never from the build: a date without a change teaches search engines to ignore it.
 */
const toolsModified = { microphone: "2026-12-28", audio: "2026-12-29" } as const satisfies Record<keyof typeof toolPaths, string>;

export const sitePages: Record<string, PageMetadata> = {
  "/": {
    title: "clemii - Free Dictation App for Mac, Speech to Text",
    description: "Free, open-source voice dictation for Mac. Write across your apps with local AI, personal writing styles and a beta assistant. Built for Apple silicon.",
    canonicalPath: "/", indexable: true, language: "en",
    alternatePaths: { en: "/", de: "/de" },
  },
  "/de": {
    title: "clemii - Kostenlose Diktier-App für den Mac mit lokaler KI",
    description: "Kostenlose Open-Source-Diktier-App für den Mac: Sprache zu Text in allen Apps, mit lokaler KI, eigenen Schreibstilen und Beta-Assistent. Für Apple Silicon.",
    canonicalPath: "/de", indexable: true, language: "de",
    alternatePaths: { en: "/", de: "/de" },
  },
  [verifiedMessagesPaths.en]: {
    title: "Verified Messages - Signed message history with clemii",
    description: "Record in clemii. Keep the recorded time and edits. Share a private encrypted link so readers can verify the signed message history in their browser.",
    canonicalPath: verifiedMessagesPaths.en, indexable: true, language: "en",
    alternatePaths: verifiedMessagesPaths,
  },
  [verifiedMessagesPaths.de]: {
    title: "Verified Messages - Signierter Verlauf deiner Nachricht",
    description: "Sprich mit clemii. Zeitpunkt und Änderungen werden erfasst. Mit einem privaten, verschlüsselten Link prüfen andere den signierten Verlauf im Browser.",
    canonicalPath: verifiedMessagesPaths.de, indexable: true, language: "de",
    alternatePaths: verifiedMessagesPaths,
  },
  [aboutPaths.en]: {
    title: "About clemii - Free, open-source voice app for Mac",
    description: "clemii is a free, open-source voice app for Mac: dictation, Live Write and an assistant, local by default. Meet the brothers, the maker and the community.",
    canonicalPath: aboutPaths.en, indexable: true, language: "en",
    alternatePaths: aboutPaths, about: { founder: "clemens-kressmann" },
  },
  [aboutPaths.de]: {
    title: "Über clemii - Kostenlose Open-Source-Sprach-App für den Mac",
    description: "Kostenlose Open-Source-App für den Mac: Diktat, Live Write und ein Assistent, standardmäßig lokal. Lerne die Brüder, den Entwickler und die Community kennen.",
    canonicalPath: aboutPaths.de, indexable: true, language: "de",
    alternatePaths: aboutPaths, about: { founder: "clemens-kressmann" },
  },
  [micTestPaths.en]: {
    title: "Mic Test Online With Playback - Check Your Microphone",
    description: "Test your mic in the browser. See the live level and hear yourself. Record 10 s and play it back. A dictation check rates your mic. Nothing is uploaded.",
    canonicalPath: micTestPaths.en, indexable: true, language: "en",
    alternatePaths: micTestPaths, modified: toolsModified.microphone,
  },
  [micTestPaths.de]: {
    title: "Mikrofon-Test online - Mikrofon testen und selber hören",
    description: "Mikrofon testen im Browser. Pegel live sehen, dich selbst hören und 10 s aufnehmen. Der Diktat-Check sagt, ob dein Mikrofon passt. Nichts wird hochgeladen.",
    canonicalPath: micTestPaths.de, indexable: true, language: "de",
    alternatePaths: micTestPaths, modified: toolsModified.microphone,
  },
  [audioToTextPaths.en]: {
    title: "Audio to Text Free, Live As You Speak - clemii",
    description: "Speak and read along, or turn a voice memo, MP3 or video into text. Free, no account, no download. Written on our server in Germany, never stored.",
    canonicalPath: audioToTextPaths.en, indexable: true, language: "en",
    alternatePaths: audioToTextPaths, modified: toolsModified.audio,
  },
  [audioToTextPaths.de]: {
    title: "Audio in Text umwandeln, kostenlos und live - clemii",
    description: "Sprich und lies mit, oder mach aus Sprachmemo, MP3 oder Video Text. Kostenlos, ohne Konto und Download. Server in Deutschland, nichts wird gespeichert.",
    canonicalPath: audioToTextPaths.de, indexable: true, language: "de",
    alternatePaths: audioToTextPaths, modified: toolsModified.audio,
  },
  [recordingsPaths.en]: {
    title: "Your recordings - clemii",
    description: "Your recordings and their text, kept in this browser.",
    canonicalPath: recordingsPaths.en, indexable: false, language: "en",
  },
  [recordingsPaths.de]: {
    title: "Deine Aufnahmen - clemii",
    description: "Deine Aufnahmen und ihr Text, gespeichert in diesem Browser.",
    canonicalPath: recordingsPaths.de, indexable: false, language: "de",
  },
  "/releases": {
    title: "clemii release notes",
    description: "See what is new, improved, and fixed in every clemii release.",
    canonicalPath: "/releases", indexable: releases.some(r => r.visibility === "public"), language: "en",
  },
};

for (const language of ["en", "de"] as const) {
  for (const page of ["impressum", "datenschutz"] as const) {
    const path = `${language === "de" ? "/de" : ""}/${page}`;
    const privacy = page === "datenschutz";
    sitePages[path] = {
      title: `${language === "de" ? privacy ? "Datenschutzerklärung" : "Impressum" : privacy ? "Privacy policy" : "Legal notice"} - clemii`,
      description: language === "de"
        ? privacy ? "Wie clemii auf der Website, beim Download und bei optionalen Verified Messages mit Daten umgeht." : "Anbieterkennzeichnung und Kontakt für clemii."
        : privacy ? "How clemii handles data on the website, during downloads and for optional Verified Messages." : "Provider identification and contact information for clemii.",
      canonicalPath: path, language, indexable: !legalConfig.isPlaceholder,
      alternatePaths: { en: `/${page}`, de: `/de/${page}` },
    };
  }
}
for (const release of releases) {
  const path = releasePath(release);
  sitePages[path] = {
    title: `clemii ${release.displayVersion} release notes`,
    description: release.summary, canonicalPath: path,
    indexable: release.visibility === "public", language: "en", modified: release.releasedAt,
    socialImage: { path: releaseImagePath(release, "jpg"), alt: `clemii's mascot on a violet gradient, for clemii ${release.displayVersion}` },
  };
}

export const privatePageMetadata: PageMetadata = {
  title: "Private message proof - clemii",
  description: "Open a private clemii link to verify its signed message history in your browser.",
  canonicalPath: "/", indexable: false, language: "en",
};

/** The not-found page, prerendered once per language and served with status 404. */
export const notFoundPages: Record<SiteLanguage, PageMetadata> = {
  en: { title: "Page not found - clemii", description: "This page does not exist on clemii.com.", canonicalPath: "/", indexable: false, language: "en" },
  de: { title: "Seite nicht gefunden - clemii", description: "Diese Seite gibt es auf clemii.com nicht.", canonicalPath: "/de", indexable: false, language: "de" },
};
/** Prerendered documents for unknown addresses, keyed in pages.json by language. */
export const notFoundDocumentKey = (language: SiteLanguage) => `404:${language}`;

/**
 * The brand's other names, the same for the site and its publisher as Google asks. The old domain
 * is not one: Google could show it as the site's name, and the redirects already tie it to clemii.com.
 */
const alternateName = ["clemii for Mac"];

/** The publisher everywhere in structured data; its logo is what Google shows for the brand. */
export const organizationData = {
  "@type": "Organization",
  "@id": `${siteOrigin}/#organization`,
  name: "clemii",
  alternateName,
  url: `${siteOrigin}/`,
  logo: { "@type": "ImageObject", url: `${siteOrigin}/logo.png`, width: 512, height: 512 },
  sameAs: ["https://github.com/decentralfreedom/clemii"],
};

/** The site's name in search results (https://developers.google.com/search/docs/appearance/site-names). */
export const websiteData = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": `${siteOrigin}/#website`,
  name: "clemii",
  alternateName,
  url: `${siteOrigin}/`,
  publisher: { "@id": organizationData["@id"] },
};

/** SoftwareApplication data for a landing page in its language; free is stated as a zero-price offer. */
export const softwareDescription = (page: PageMetadata) => ({
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "clemii",
  url: `${siteOrigin}${page.canonicalPath}`,
  description: page.description,
  inLanguage: page.language,
  applicationCategory: "ProductivityApplication",
  operatingSystem: "macOS 15 or later",
  processorRequirements: "Apple silicon (M1 or later)",
  isAccessibleForFree: true,
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  license: "https://github.com/decentralfreedom/clemii/blob/main/LICENSING.md",
  sameAs: ["https://github.com/decentralfreedom/clemii"],
  publisher: { "@id": organizationData["@id"] },
});

/** Pages that are a landing page, in either language. */
export const landingPaths = ["/", "/de"];

/** Site paths that exist independently of the blog (blog articles may link to them). */
// Blog pages exist only for languages with at least one published article, so
// an empty blog is never served or indexed.
const blogLanguagesWithPosts = (["en", "de"] as BlogLanguage[]).filter((lang) => blogPosts.some((post) => post.lang === lang));
for (const lang of ["en", "de"] as BlogLanguage[]) {
  const articles = blogPosts.filter((post) => post.lang === lang);
  if (!articles.length) continue;
  const copy = blogCopy[lang];
  sitePages[copy.indexPath] = {
    title: copy.indexTitle, description: copy.indexDescription, canonicalPath: copy.indexPath,
    indexable: true, language: lang, modified: articles.map((post) => post.updated).sort().at(-1),
  };
  for (const post of articles) {
    sitePages[post.path] = {
      title: post.title, description: post.description, canonicalPath: post.path,
      indexable: true, language: lang, modified: post.updated,
      article: {
        heading: post.heading, author: post.author,
        published: post.published, modified: post.updated, imageAlt: post.imageAlt, image: post.socialImage,
      },
    };
  }
  // The trust pages say the same in both languages, so each names the other
  // as its alternate once both blogs exist (else the alternate would be a 404).
  const policyPage = (pathOf: (lang: BlogLanguage) => string, title: string, description: string): PageMetadata => ({
    title, description, canonicalPath: pathOf(lang), indexable: true, language: lang,
    ...(blogLanguagesWithPosts.length === 2 ? { alternatePaths: { en: pathOf("en"), de: pathOf("de") } } : {}),
  });
  sitePages[editorialPolicyPath(lang)] = policyPage(editorialPolicyPath, copy.editorialTitle, copy.editorialDescription);
  sitePages[howWeComparePath(lang)] = policyPage(howWeComparePath, copy.howWeCompareTitle, copy.howWeCompareDescription);
  for (const author of new Set(articles.map((post) => post.author))) {
    // build-blog rejects unknown authors; this only skips stale generated data
    // while the generator itself imports this module to regenerate it.
    if (!(author in blogAuthors)) continue;
    const path = authorPath(lang, author);
    const own = articles.filter((post) => post.author === author);
    const { name, role } = blogAuthors[author];
    sitePages[path] = {
      title: `${name} - ${role[lang]}`,
      description: copy.authorDescription(name),
      canonicalPath: path, indexable: true, language: lang,
      modified: own.map((post) => post.updated).sort().at(-1), profile: { author },
    };
  }
}
