// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { sitePages, type SiteLanguage } from "../../../shared/site";
import { audioToTextPaths } from "../../../shared/transcription";
import { DocumentMetadata } from "../../components/DocumentMetadata";
import { Footer } from "../../layout/Footer";
import { m } from "../../paraglide/messages";
import { Questions } from "../parts";
import { Languages, MacBand, Uses } from "./Below";
import { LiveTranscriber } from "./LiveTranscriber";
import { ToolHeader } from "../ToolHeader";
import "./audio-to-text.css";
import "./tape.css";

const articleLinks = {
  build: "/blog/local-speech-to-text-mac-app",
  youtube: "/blog/youtube-video-transcript",
};

function Arrow() {
  return <svg className="att-arrow" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 8h9M7 4l4 4-4 4" /></svg>;
}

/** The audio-to-text tool's page: `/audio-to-text` in English, `/de/audio-transkribieren` in German. */
export function AudioToTextPage({ lang = "en" }: { lang?: SiteLanguage }) {
  // A link to an article shows only while that article is published in this build (as on the mic test).
  const published = (href: string) => sitePages[href] ? href : undefined;
  const more = (href: string, label: string) => published(href) && <> <a className="att-more" href={published(href)}>{label}<Arrow /></a></>;
  const faq = [
    { q: m.live_faq_upload_q(), short: m.show_q_upload(), a: m.live_faq_upload_a() },
    { q: m.att_faq_free_q(), short: m.show_q_free(), a: <>{m.live_faq_free_a()}{more(articleLinks.build, m.att_faq_build_link())}</> },
    { q: m.live_faq_accuracy_q(), short: m.show_q_accuracy(), a: m.live_faq_accuracy_a() },
    { q: m.att_faq_youtube_q(), short: m.show_q_youtube(), a: <>{m.att_faq_youtube_a()}{more(articleLinks.youtube, m.att_faq_youtube_link())}</> },
  ];
  return <div className="att-page">
    <DocumentMetadata {...sitePages[audioToTextPaths[lang]]!} />
    <ToolHeader lang={lang} current="audio" note={m.mac_bar()} />
    <main id="main">
      <section aria-labelledby="att-title">
        <h1 id="att-title" className="att-live">{m.ton_title()} {m.ton_title_note()}</h1>
        <p className="att-live">{m.show_people()}</p>
        <LiveTranscriber />
      </section>

      <Uses />
      <Languages />
      <Questions title={m.att_faq_title()} items={faq} />
      <MacBand />
    </main>
    <Footer />
  </div>;
}

/** /de/audio-transkribieren. */
export function GermanAudioToTextPage() {
  return <AudioToTextPage lang="de" />;
}
