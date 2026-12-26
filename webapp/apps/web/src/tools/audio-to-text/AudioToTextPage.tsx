// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { sitePages, type SiteLanguage } from "../../../shared/site";
import { audioToTextPaths } from "../../../shared/transcription";
import { AppleIcon } from "../../components/AppleIcon";
import { DocumentMetadata } from "../../components/DocumentMetadata";
import { DownloadLink } from "../../components/DownloadExperience";
import { Footer } from "../../layout/Footer";
import { Header } from "../../layout/Header";
import { m } from "../../paraglide/messages";
import { LiveTranscriber } from "./LiveTranscriber";
import "./audio-to-text.css";
import "./live.css";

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
  const faq = [
    { q: m.att_faq_youtube_q(), a: m.att_faq_youtube_a(), link: { href: published(articleLinks.youtube), label: m.att_faq_youtube_link() } },
    { q: m.live_faq_upload_q(), a: m.live_faq_upload_a() },
    { q: m.live_faq_accuracy_q(), a: m.live_faq_accuracy_a() },
    { q: m.att_faq_languages_q(), a: m.att_faq_languages_a() },
    { q: m.att_faq_free_q(), a: m.live_faq_free_a(), link: { href: published(articleLinks.build), label: m.att_faq_build_link() } },
  ];
  return <div className="att-page">
    <DocumentMetadata {...sitePages[audioToTextPaths[lang]]!} />
    <Header theme="auto" />
    <main id="main">
      <section className="live-hero" aria-labelledby="att-title">
        <h1 id="att-title">{m.live_title().replace("\n", " ")}</h1>
        <LiveTranscriber />
        <div className="live-mac">{m.live_mac()} <DownloadLink variant="custom" className=""><AppleIcon />{m.live_mac_link()}</DownloadLink></div>
      </section>

      <div className="att-content live-read">
        <section aria-labelledby="att-uses">
          <h2 id="att-uses">{m.live_uses_title()}</h2>
          <div className="live-three">
            <article><h3>{m.live_speak_title()}</h3><p>{m.live_speak()}</p></article>
            <article><h3>{m.live_memo_title()}</h3><p>{m.live_memo()}</p></article>
            <article><h3>{m.live_video_title()}</h3><p>{m.live_video()}</p></article>
          </div>
        </section>

        <section aria-labelledby="att-faq">
          <h2 id="att-faq">{m.att_faq_title()}</h2>
          <dl className="att-faq">
            {faq.map((item) => <div key={item.q}>
              <dt>{item.q}</dt>
              <dd>{item.a}{item.link?.href && <> <a className="att-more" href={item.link.href}>{item.link.label}<Arrow /></a></>}</dd>
            </div>)}
          </dl>
        </section>
      </div>
    </main>
    <Footer />
  </div>;
}

/** /de/audio-transkribieren. */
export function GermanAudioToTextPage() {
  return <AudioToTextPage lang="de" />;
}
