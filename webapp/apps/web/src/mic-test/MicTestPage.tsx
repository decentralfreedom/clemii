// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { Fragment } from "react";
import { micTestPaths, sitePages, type SiteLanguage } from "../../shared/site";
import { AppleIcon } from "../components/AppleIcon";
import { DocumentMetadata } from "../components/DocumentMetadata";
import { DownloadLink } from "../components/DownloadExperience";
import { Footer } from "../layout/Footer";
import { Header } from "../layout/Header";
import { m } from "../paraglide/messages";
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
    [m.mic_faq_private_q(), m.mic_faq_private_a()],
    [m.mic_faq_phone_q(), m.mic_faq_phone_a()],
    [m.mic_faq_permission_q(), m.mic_faq_permission_a()],
    [m.mic_faq_mac_q(), m.mic_faq_mac_a()],
  ];
  return <div className="mic-page">
    <DocumentMetadata {...sitePages[micTestPaths[lang]]!} />
    <Header />
    <main id="main">
      {/* The tool owns the first screen: a full-width stage, not a card on the page. */}
      <section className="mic-stage" aria-labelledby="mic-title">
        <div className="mic-shell mic-top">
          <header className="mic-intro">
            <h1 id="mic-title">{m.mic_title()}</h1>
            <p className="mic-private"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></svg>{m.mic_private()}</p>
          </header>
          <MicTester lang={lang} />
          {/* During the test the title folds away; its name and promise sit under the device. */}
          <p className="mic-live-note" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></svg><strong>{m.mic_title()}</strong> · {m.mic_private()}</p>
        </div>
      </section>

      <article className="mic-shell mic-guide blog-prose" aria-label={m.mic_answer_title()}>
        <section>
          <h2>{m.mic_answer_title()}</h2>
          <p>{m.mic_answer_body()}</p>
        </section>
        <section>
          <h2>{m.mic_mac_title()}</h2>
          <p>{m.mic_mac_body()}</p>
          <List text={m.mic_mac_steps()} />
          <p>{m.mic_mac_builtin()}</p>
        </section>
        <section>
          <h2>{m.mic_readings_title()}</h2>
          <p>{m.mic_readings_body()}</p>
          <List text={m.mic_readings_list()} />
          <p>{m.mic_readings_note()}</p>
        </section>
        <section>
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
        <section className="mic-guide-faq">
          <h2>{m.mic_faq_title()}</h2>
          <div className="mic-faq">
            {faq.map(([question, answer]) => <div key={question} className="mic-faq-item">
              <h3>{question}</h3>
              <p><Rich text={answer!} links={links} /></p>
            </div>)}
          </div>
        </section>
      </article>

      <section className="mic-shell mic-cta" aria-labelledby="mic-cta-title">
        <div className="mic-cta-card">
          <h2 id="mic-cta-title">{m.mic_cta_title()}</h2>
          <p>{m.mic_cta_body()}</p>
          <DownloadLink variant="custom" className="mic-download"><AppleIcon />{m.download_for_mac()}</DownloadLink>
          <p className="mic-cta-req"><span>{m.download_requirements()}</span> · <span>{m.mic_cta_macos()}</span></p>
          {links.dictate && <p className="mic-cta-more"><Rich text={m.mic_cta_dictate()} links={links} /></p>}
        </div>
      </section>
    </main>
    <Footer />
  </div>;
}

/** /de/mikrofon-test. */
export function GermanMicTestPage() {
  return <MicTestPage lang="de" />;
}
