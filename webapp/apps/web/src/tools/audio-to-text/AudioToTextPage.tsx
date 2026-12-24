// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { sitePages, type SiteLanguage } from "../../../shared/site";
import { audioToTextPaths, modelBytes } from "../../../shared/transcription";
import { AppleIcon } from "../../components/AppleIcon";
import { DocumentMetadata } from "../../components/DocumentMetadata";
import { DownloadLink } from "../../components/DownloadExperience";
import { Footer } from "../../layout/Footer";
import { Header } from "../../layout/Header";
import { m } from "../../paraglide/messages";
import { TranscriberTool } from "./TranscriberTool";
import "./audio-to-text.css";

/**
 * Numbers the page states, each from our own measurement of this page in
 * Chrome 151 (headless) on a MacBook Pro with an M5 chip, 24 December 2026
 * (docs/user-journeys/audio-to-text.md): word error rates on the first 20
 * FLEURS test recordings per language, and a 10-minute file of FLEURS speech.
 */
export const measured = {
  werEnglish: "4.1", werGerman: "4.7", nativeEnglish: "4.8", nativeGerman: "4.0",
  longMinutes: "10", longSeconds: "61", speed: "10", firstText: "4.5", peakGigabytes: "2", memoryPerHour: "230",
} as const;

const articleLinks = {
  compare: "/blog/whisper-vs-parakeet-mac",
  build: "/blog/local-speech-to-text-mac-app",
  youtube: "/blog/youtube-video-transcript",
};

function Arrow() {
  return <svg className="att-arrow" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 8h9M7 4l4 4-4 4" /></svg>;
}

/** The audio-to-text tool's page: `/audio-to-text` in English, `/de/audio-transkribieren` in German. */
export function AudioToTextPage({ lang = "en" }: { lang?: SiteLanguage }) {
  const size = String(Math.round(modelBytes / 1_000_000));
  /** A measured number as the page's language writes it: 4.1 in English, 4,1 in German. */
  const n = (value: string) => lang === "de" ? value.replace(".", ",") : value;
  // A link to an article shows only while that article is published in this build (as on the mic test).
  const published = (href: string) => sitePages[href] ? href : undefined;
  const faq = [
    { q: m.att_faq_youtube_q(), a: m.att_faq_youtube_a(), link: { href: published(articleLinks.youtube), label: m.att_faq_youtube_link() } },
    { q: m.att_faq_upload_q(), a: m.att_faq_upload_a() },
    { q: m.att_faq_languages_q(), a: m.att_faq_languages_a() },
    { q: m.att_faq_offline_q(), a: m.att_faq_offline_a() },
    { q: m.att_faq_free_q(), a: m.att_faq_free_a(), link: { href: published(articleLinks.build), label: m.att_faq_build_link() } },
  ];
  return <div className="att-page">
    <DocumentMetadata {...sitePages[audioToTextPaths[lang]]!} />
    <Header theme="auto" />
    <main id="main">
      <section className="att-hero" aria-labelledby="att-title">
        <p className="att-eyebrow">{m.att_eyebrow()}</p>
        <h1 id="att-title">{m.att_title().split("\n").map((line, index) => <span key={index}>{line}</span>)}</h1>
        <p className="att-lead">{m.att_lead()}</p>
        <TranscriberTool />
      </section>

      <div className="att-content">
        <section aria-labelledby="att-answer">
          <h2 id="att-answer">{m.att_answer_title()}</h2>
          <p>{m.att_answer_body({ size })}</p>
        </section>

        <section aria-labelledby="att-mac">
          <h2 id="att-mac">{m.att_mac_title()}</h2>
          <p>{m.att_mac_intro()}</p>
          <div className="att-cards">
            <article><h3>{m.att_mac_memo_title()}</h3><p>{m.att_mac_memo()}</p></article>
            <article><h3>{m.att_mac_mp3_title()}</h3><p>{m.att_mac_mp3()}</p></article>
            <article><h3>{m.att_mac_video_title()}</h3><p>{m.att_mac_video()}</p></article>
          </div>
        </section>

        <section aria-labelledby="att-accuracy">
          <h2 id="att-accuracy">{m.att_accuracy_title()}</h2>
          <p>{m.att_accuracy_body({ en: n(measured.werEnglish), de: n(measured.werGerman), nativeEn: n(measured.nativeEnglish), nativeDe: n(measured.nativeGerman) })}</p>
          <p>{m.att_accuracy_limits()}</p>
          {published(articleLinks.compare) && <p><a className="att-more" href={articleLinks.compare}>{m.att_accuracy_more()}<Arrow /></a></p>}
        </section>

        <section aria-labelledby="att-limits">
          <h2 id="att-limits">{m.att_limits_title()}</h2>
          <p>{m.att_limits_body({ perHour: measured.memoryPerHour, minutes: measured.longMinutes, seconds: measured.longSeconds, speed: measured.speed, first: n(measured.firstText), peak: measured.peakGigabytes })}</p>
          <p>{m.att_limits_long()}</p>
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

        <section className="att-cta" aria-labelledby="att-cta">
          <h2 id="att-cta">{m.att_cta_title()}</h2>
          <p>{m.att_cta_body()}</p>
          <DownloadLink variant="custom" className="att-cta-button"><AppleIcon />{m.download_for_mac()}</DownloadLink>
          <span className="att-cta-req">{m.download_requirements()} · {m.mic_cta_macos()}</span>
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
