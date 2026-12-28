// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { Fragment } from "react";
import { micTestPaths, sitePages, type SiteLanguage } from "../../shared/site";
import { AppleIcon } from "../components/AppleIcon";
import { DocumentMetadata } from "../components/DocumentMetadata";
import { DownloadLink } from "../components/DownloadExperience";
import { Footer } from "../layout/Footer";
import { m } from "../paraglide/messages";
import { Bars, Questions } from "../tools/audio-to-text/Below";
import { ToolHeader } from "../tools/audio-to-text/ToolHeader";
import "../tools/audio-to-text/audio-to-text.css";
import "../tools/audio-to-text/tape.css";
import { MicTester } from "./MicTester";
import "./mic-test.css";

/** The blog's guides this page points to, in each language; a link shows only while its article is published. */
const guides: Record<SiteLanguage, { dictation: string; dictate: string }> = {
  en: { dictation: "/blog/dictation-not-working-on-mac", dictate: "/blog/how-to-dictate-on-mac" },
  de: { dictation: "/de/blog/diktierfunktion-mac#wenn-die-diktierfunktion-nicht-funktioniert", dictate: "/de/blog/diktierfunktion-mac" },
};

/**
 * A message with links written as [text](key). A key without a page (an article not published in
 * this build) leaves its text plain, so the page never links to a missing address.
 */
function Rich({ text, links }: { text: string; links: Record<string, string | undefined> }) {
  const parts = text.split(/(\[[^\]]+\]\([a-z]+\))/);
  return <>{parts.map((part, index) => {
    const link = /^\[([^\]]+)\]\(([a-z]+)\)$/.exec(part);
    const href = link && links[link[2]!];
    return link ? href ? <a key={index} href={href}>{link[1]}</a> : <Fragment key={index}>{link[1]}</Fragment> : <Fragment key={index}>{part}</Fragment>;
  })}</>;
}

const List = ({ text }: { text: string }) => <ul>{text.split("\n").map((item) => <li key={item}>{item}</li>)}</ul>;

/** The microphone test; `/mic-test` in English and `/de/mikrofon-test` in German share one design. */
export function MicTestPage({ lang = "en" }: { lang?: SiteLanguage }) {
  const published = (href: string) => sitePages[href.split("#")[0]!] ? href : undefined;
  const links = {
    dictation: published(guides[lang].dictation),
    dictate: published(guides[lang].dictate),
    privacy: lang === "de" ? "/de/datenschutz" : "/datenschutz",
  };
  const faq = [
    { q: m.mic_faq_private_q(), short: m.mic_faq_private_short(), a: <Rich text={m.mic_faq_private_a()} links={links} /> },
    { q: m.mic_faq_phone_q(), short: m.mic_faq_phone_short(), a: m.mic_faq_phone_a() },
    { q: m.mic_faq_permission_q(), short: m.mic_faq_permission_short(), a: m.mic_faq_permission_a() },
    { q: m.mic_faq_mac_q(), short: m.mic_faq_mac_short(), a: m.mic_faq_mac_a() },
  ];
  return <div className="att-page mic-page">
    <DocumentMetadata {...sitePages[micTestPaths[lang]]!} />
    <ToolHeader lang={lang} current="mic" note={m.mac_bar_dictate()} />
    <main id="main">
      {/* The first screen: a band for the voice and a black panel with one switch, edge to edge. */}
      <section className="mic-stage" aria-labelledby="mic-title">
        <header className="mic-intro">
          <h1 id="mic-title">{m.mic_title()}</h1>
          <p className="mic-private">{m.mic_private()}</p>
        </header>
        <MicTester lang={lang} />
      </section>

      {/* The pictures are decoration: the text under each says the same. */}
      <article className="mic-guide" aria-label={m.mic_answer_title()}>
        <section>
          <h2>{m.mic_answer_title()}</h2>
          <p>{m.mic_answer_body()}</p>
        </section>
        <section>
          <div className="mic-picture is-input" aria-hidden="true">{Array.from({ length: 15 }, (_, index) => <i key={index} />)}</div>
          <h2>{m.mic_mac_title()}</h2>
          <p>{m.mic_mac_body()}</p>
          <List text={m.mic_mac_steps()} />
          <p>{m.mic_mac_builtin()}</p>
        </section>
        <section>
          <div className="mic-picture is-scale" aria-hidden="true"><div><i /></div>{[-60, -40, -20, -10, 0].map((db) => <span key={db} style={{ left: `${(db + 60) / 0.6}%` }}>{db}</span>)}</div>
          <h2>{m.mic_readings_title()}</h2>
          <p>{m.mic_readings_body()}</p>
          <List text={m.mic_readings_list()} />
          <p>{m.mic_readings_note()}</p>
        </section>
        <section>
          <div className="mic-picture is-echo" aria-hidden="true"><Bars count={72} seed={311} /><Bars count={72} seed={311} /></div>
          <h2>{m.mic_hear_title()}</h2>
          <p>{m.mic_hear_body()}</p>
          <p>{m.mic_hear_mac()}</p>
        </section>
        <section>
          <h2>{m.mic_broken_title()}</h2>
          <p>{m.mic_broken_body()}</p>
          <List text={m.mic_broken_list()} />
          {links.dictation && <p><Rich text={m.mic_broken_more()} links={links} /></p>}
        </section>
        <section>
          <h2>{m.mic_noise_h2()}</h2>
          <p>{m.mic_noise_body()}</p>
          <List text={m.mic_noise_list()} />
        </section>
        <section>
          <h2>{m.mic_quiet_title()}</h2>
          <p>{m.mic_quiet_body()}</p>
          <List text={m.mic_quiet_list()} />
        </section>
      </article>

      <Questions title={m.mic_faq_title()} items={faq} />

      <section className="ton-mac mic-cta" aria-labelledby="mic-cta-title">
        <h2 id="mic-cta-title">{m.mic_cta_title()}</h2>
        <p>{m.mic_cta_body()}</p>
        <DownloadLink variant="custom" className="ton-button is-main"><AppleIcon />{m.download_for_mac()}</DownloadLink>
        <p className="mic-cta-small"><span>{m.download_requirements()}</span> · <span>{m.mic_cta_macos()}</span></p>
        {links.dictate && <p className="mic-cta-small"><Rich text={m.mic_cta_dictate()} links={links} /></p>}
      </section>
    </main>
    <Footer />
  </div>;
}

/** /de/mikrofon-test. */
export function GermanMicTestPage() {
  return <MicTestPage lang="de" />;
}
