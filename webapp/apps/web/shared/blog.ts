// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import type { BlogAuthorId } from "@clemii/article/authors";
import type { BlogArticleType, BlogClusterId, BlogLanguage } from "@clemii/article/taxonomy";

/** Public metadata of a published article. Generated; HTML lives in its own chunk. */
export type BlogPostMetadata = {
  slug: string;
  lang: BlogLanguage;
  path: string;
  title: string;
  description: string;
  heading: string;
  type: BlogArticleType;
  cluster: BlogClusterId;
  author: BlogAuthorId;
  published: string;
  updated: string;
  imageAlt: string;
  /** The title image above the article, as responsive WebP; absent when the article has none. */
  titleImage?: { src: string; srcset: string; sizes: string; width: number; height: number; alt: string };
  readingMinutes: number;
  toc: ReadonlyArray<{ id: string; text: string }>;
  /** A 1200x630 PNG used in link previews and structured data: the title image, or a cover drawn from the title. */
  socialImage: string;
  /** The same artwork as an 800px WebP for article cards. */
  cardImage: string;
};

export const blogCopy = {
  en: {
    indexPath: "/blog",
    indexTitle: "clemii blog - Dictation and local AI on Mac",
    indexDescription: "Practical guides to voice dictation, speech-to-text and local AI on Mac, written by the team that builds clemii, the free and open-source dictation app.",
    heading: "The clemii blog",
    lead: "Practical guides to dictation, speech-to-text and local AI on Mac.",
    readingTime: (minutes: number) => `${minutes} min read`,
    readingTimeShort: (minutes: number) => `${minutes} min`,
    published: "Published",
    updated: "Updated",
    related: "Keep reading",
    allArticles: "All articles",
    imageViewer: "Image at full size. Click or press Escape to close.",
    readArticle: "Read article",
    topics: "Topics",
    allTopics: "All",
    editorialTitle: "Editorial policy - clemii blog",
    editorialHeading: "Editorial policy",
    editorialDescription: "How the clemii blog researches, tests, writes and corrects its articles: primary sources with dates, our own tests, reviewed AI use and no affiliate links.",
    howWeCompareTitle: "How we compare - clemii blog",
    howWeCompareHeading: "How we compare",
    howWeCompareDescription: "How the clemii blog compares dictation apps for Mac: facts from vendor pages with dates, public user feedback as opinions, our open benchmarks and limits.",
    writtenBy: "Written by",
    share: "Share",
    copyLink: "Copy link",
    linkCopied: "Link copied",
    shareOn: (network: string) => `Share on ${network}`,
    shareByEmail: "Share by email",
    viewProfile: "View profile",
    authorDescription: (name: string) => `Articles by ${name} on dictation, speech-to-text and local AI on Mac, with background and profiles.`,
    authorArticles: "Articles",
    authorElsewhere: "Elsewhere",
    ctaTitle: "Dictate on your Mac, with models that run locally",
    ctaDownload: "Download for Mac",
    ctaMobile: "Get clemii for Mac",
    // The download card replays one dictation; HUD labels match the app.
    // The download band replays one dictation per loop, each into an app with its own look.
    // App names and HUD labels match the app, which is in English.
    ctaDemos: [
      { kind: "mail", app: "Mail", title: "New Message", fields: [["To:", "Anna Weber"], ["Subject:", "Pitch deck feedback"]],
        text: "Hi Anna, thanks for the sharp notes on the deck. I'll rework the pricing slide and send it before Friday's call." },
      { kind: "slack", app: "Slack", title: "# product", from: "Lea", earlier: "Is the new onboarding ready for review?",
        text: "Yes, it's ready. Leave comments on anything that feels off and I'll fix it before tomorrow's release." },
      { kind: "terminal", app: "Terminal", title: "claude ~/clemii", prompt: "claude",
        text: "Give every download demo its own app layout, keep the word count exact and run the blog tests." },
    ],
    ctaBody: "clemii is free and open source. Your dictation and AI models run on your Mac; web search, model downloads, updates and optional Verified Messages use the internet.",
    by: "By",
  },
  de: {
    indexPath: "/de/blog",
    indexTitle: "clemii Blog - Diktieren und lokale KI auf dem Mac",
    indexDescription: "Praktische Anleitungen zu Diktat, Spracherkennung und lokaler KI auf dem Mac, geschrieben vom Team hinter clemii, der kostenlosen Open-Source-Diktier-App.",
    heading: "Der clemii Blog",
    lead: "Praktische Anleitungen zu Diktat, Spracherkennung und lokaler KI auf dem Mac.",
    readingTime: (minutes: number) => `${minutes} Min. Lesezeit`,
    readingTimeShort: (minutes: number) => `${minutes} Min.`,
    published: "Veröffentlicht",
    updated: "Aktualisiert",
    related: "Weiterlesen",
    allArticles: "Alle Artikel",
    imageViewer: "Bild in voller Größe. Zum Schließen klicken oder Escape drücken.",
    readArticle: "Artikel lesen",
    topics: "Themen",
    allTopics: "Alle",
    editorialTitle: "Redaktionelle Richtlinien - clemii Blog",
    editorialHeading: "Redaktionelle Richtlinien",
    editorialDescription: "Wie der clemii Blog Artikel recherchiert, testet, schreibt und korrigiert: Primärquellen mit Datum, eigene Tests, geprüfter KI-Einsatz, keine Affiliate-Links.",
    howWeCompareTitle: "So wird verglichen - clemii Blog",
    howWeCompareHeading: "So wird verglichen",
    howWeCompareDescription: "Wie der clemii Blog Diktier-Apps für den Mac vergleicht: Fakten von Herstellerseiten mit Datum, Nutzerstimmen als Meinungen, offene Benchmarks und Grenzen.",
    writtenBy: "Geschrieben von",
    share: "Teilen",
    copyLink: "Link kopieren",
    linkCopied: "Link kopiert",
    shareOn: (network: string) => `Auf ${network} teilen`,
    shareByEmail: "Per E-Mail teilen",
    viewProfile: "Profil ansehen",
    authorDescription: (name: string) => `Artikel von ${name} zu Diktat, Spracherkennung und lokaler KI auf dem Mac, mit Hintergrund und Profilen.`,
    authorArticles: "Artikel",
    authorElsewhere: "Profile",
    ctaTitle: "Diktieren auf dem Mac, mit Modellen, die lokal laufen",
    ctaDownload: "Download für Mac",
    ctaMobile: "clemii für den Mac holen",
    ctaDemos: [
      { kind: "mail", app: "Mail", title: "Neue E-Mail", fields: [["An:", "Anna Weber"], ["Betreff:", "Feedback zum Pitch Deck"]],
        text: "Hallo Anna, danke für die klaren Anmerkungen. Die überarbeitete Preisfolie kommt vor dem Termin am Freitag." },
      { kind: "slack", app: "Slack", title: "# produkt", from: "Lea", earlier: "Ist das neue Onboarding bereit für das Review?",
        text: "Ja, ist bereit. Anmerkungen bitte direkt als Kommentar, Korrekturen folgen vor dem Release morgen." },
      { kind: "terminal", app: "Terminal", title: "claude ~/clemii", prompt: "claude",
        text: "Jede Download-Demo bekommt ein eigenes App-Layout, die Wortzahl bleibt exakt, danach die Blog-Tests ausführen." },
    ],
    ctaBody: "clemii ist kostenlos und Open Source. Diktat und KI-Modelle laufen auf dem Mac; Websuche, Modell-Downloads, Updates und optionale Verified Messages nutzen das Internet.",
    by: "Von",
  },
} as const;
