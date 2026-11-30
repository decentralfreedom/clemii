// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { siApple, siDiscord, siGithub } from "simple-icons";
import type { ReactNode } from "react";
import { authorPath, blogAuthors } from "@clemii/article/authors";
import { legalConfig } from "../../shared/legal";
import { aboutPaths, communityLinks, sitePages, type SiteLanguage } from "../../shared/site";
import { big, small } from "../landing/hero/brothers";
import { DocumentMetadata } from "../components/DocumentMetadata";
import { DownloadLink } from "../components/DownloadExperience";
import { ClemiiAvatar } from "../landing/ClemiiMascot";
import { Footer } from "../layout/Footer";
import { Header } from "../layout/Header";
import { Lines } from "../i18n/Lines";
import { m } from "../paraglide/messages";
import brothers from "../media/mascot/brothers.webp";
import brothersSmall from "../media/mascot/brothers-small.webp";
import "./about.css";

const maker = "clemens-kressmann" as const;

function Arrow() {
  return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h14m-5-5 5 5-5 5" /></svg>;
}

function Icon({ children }: { children: ReactNode }) {
  return <span className="about-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none">{children}</svg></span>;
}

/** A brother's ribbon, as the logo paints it: his colours from his head to his cape's tip. */
function Ribbon({ colours }: { colours: string[] }) {
  return <span className="about-ribbon" aria-hidden="true" style={{ background: `linear-gradient(135deg, ${colours.join(", ")})` }} />;
}

/** The about page; `/about` in English and `/de/ueber-clemii` in German share one design. */
export function AboutPage({ lang = "en" }: { lang?: SiteLanguage }) {
  const author = blogAuthors[maker];
  // A profile page exists only for a language whose blog has articles.
  const profile = [authorPath(lang, maker), authorPath("en", maker)].find((path) => sitePages[path]);
  const privacy = lang === "de" ? "/de/datenschutz" : "/datenschutz";
  const email = legalConfig.operator.email;
  return <div className="about-page">
    <DocumentMetadata {...sitePages[aboutPaths[lang]]!} />
    <Header />
    <main id="main">
      <section className="about-hero" aria-labelledby="about-title">
        <div className="about-hero-copy">
          <p className="about-kicker">{m.about_kicker()}</p>
          <h1 id="about-title"><Lines text={m.about_title()} /></h1>
          <p className="about-lead">{m.about_lead()}</p>
        </div>
        <figure className="about-hero-art">
          <span className="about-globe" aria-hidden="true" />
          <span className="about-orbit" aria-hidden="true" />
          <img src={brothers} srcSet={`${brothersSmall} 560w, ${brothers} 960w`} sizes="(max-width: 760px) calc(100vw - 48px), 560px" width="960" height="639" alt={m.about_art_alt()} fetchPriority="high" />
        </figure>
      </section>

      <section className="about-section about-what" aria-labelledby="about-what-title">
        <h2 id="about-what-title">{m.about_what_title()}</h2>
        <ul className="about-cards">
          <li>
            <Icon><path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM6 11a6 6 0 0 0 12 0M12 17v4" /></Icon>
            <h3>{m.about_what_dictation_title()}</h3>
            <p>{m.about_what_dictation_body()}</p>
          </li>
          <li>
            <Icon><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4ZM13.5 6.5l4 4M17 15l1 2 2 1-2 1-1 2-1-2-2-1 2-1 1-2Z" /></Icon>
            <h3>{m.about_what_write_title()}</h3>
            <p>{m.about_what_write_body()}</p>
          </li>
          <li>
            <Icon><path d="M20 11.5a7.5 7.5 0 0 1-11 6.6L4 20l1.6-4.2A7.5 7.5 0 1 1 20 11.5ZM9 11.5h.01M12.5 11.5h.01M16 11.5h.01" /></Icon>
            <h3>{m.about_what_assistant_title()} <span className="about-badge">{m.about_what_assistant_badge()}</span></h3>
            <p>{m.about_what_assistant_body()}</p>
          </li>
        </ul>
      </section>

      <section className="about-section about-principles" aria-labelledby="about-principles-title">
        <h2 id="about-principles-title"><Lines text={m.about_principles_title()} /></h2>
        <dl>
          <div><dt>{m.about_principle_local_title()}</dt><dd>{m.about_principle_local_body()}</dd></div>
          <div><dt>{m.about_principle_cloud_title()}</dt><dd>{m.about_principle_cloud_body()}</dd></div>
          <div><dt>{m.about_principle_open_title()}</dt><dd>{m.about_principle_open_body()}<a href={communityLinks.github} target="_blank" rel="noopener noreferrer">{m.about_principle_open_link()}<Arrow /></a></dd></div>
          <div><dt>{m.about_principle_privacy_title()}</dt><dd>{m.about_principle_privacy_body()}<a href={privacy}>{m.about_principle_privacy_link()}<Arrow /></a></dd></div>
          <div><dt>{m.about_principle_verified_title()}</dt><dd>{m.about_principle_verified_body()}<a href="/verified-messages">{m.about_principle_verified_link()}<Arrow /></a></dd></div>
        </dl>
      </section>

      <section className="about-brothers" aria-labelledby="about-brothers-title">
        <div className="about-brothers-inner">
          <img className="about-brothers-mark" src="/clemii-mark.svg" width="408" height="408" alt="" />
          <div>
            <h2 id="about-brothers-title">{m.about_brothers_title()}</h2>
            <p>{m.about_brothers_body()}</p>
            <ul>
              <li><ClemiiAvatar className="about-brother-face" /><div><h3>{m.about_brother_small_name()}</h3><p>{m.about_brother_small_body()}</p><Ribbon colours={small.colours} /></div></li>
              <li><ClemiiAvatar className="about-brother-face" brother="big" /><div><h3>{m.about_brother_big_name()}</h3><p>{m.about_brother_big_body()}</p><Ribbon colours={big.colours} /></div></li>
            </ul>
          </div>
        </div>
      </section>

      <section className="about-section about-maker" aria-labelledby="about-maker-title">
        <h2 id="about-maker-title">{m.about_maker_title()}</h2>
        <article className="about-maker-card">
          <img src={author.image} width="192" height="192" alt={author.name} loading="lazy" decoding="async" />
          <div>
            <h3>{author.name}</h3>
            <p className="about-maker-role">{author.role[lang]}</p>
            <p>{author.bio[lang]}</p>
            <p className="about-maker-links">
              {author.sameAs.map((link) => <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer me">{link.label}<Arrow /></a>)}
              {profile && <a href={profile}>{m.about_maker_author_page()}<Arrow /></a>}
            </p>
          </div>
        </article>
      </section>

      <section className="about-section about-involved" aria-labelledby="about-involved-title">
        <div className="about-involved-intro">
          <h2 id="about-involved-title"><Lines text={m.about_involved_title()} /></h2>
          <p>{m.about_involved_body()}</p>
        </div>
        <ul className="about-links">
          <li><a href={communityLinks.discord} target="_blank" rel="noopener noreferrer"><svg className="about-link-logo" viewBox="0 0 24 24" aria-hidden="true"><path d={siDiscord.path} fill="currentColor" /></svg><strong>{m.about_involved_discord_title()}</strong><span>{m.about_involved_discord_body()}</span><Arrow /></a></li>
          <li><a href={communityLinks.issues} target="_blank" rel="noopener noreferrer"><svg className="about-link-logo" viewBox="0 0 24 24" aria-hidden="true"><path d={siGithub.path} fill="currentColor" /></svg><strong>{m.about_involved_issues_title()}</strong><span>{m.about_involved_issues_body()}</span><Arrow /></a></li>
          <li><a href={`mailto:${email}`}><svg className="about-link-logo" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3" stroke="currentColor" strokeWidth="1.6" /><path d="m4 7 8 6 8-6" stroke="currentColor" strokeWidth="1.6" /></svg><strong>{m.about_involved_contact_title()}</strong><span>{m.about_involved_contact_body()} {email}</span><Arrow /></a></li>
        </ul>
        <div className="about-download">
          <DownloadLink variant="custom" className="about-download-button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={siApple.path} fill="currentColor" /></svg>{m.download_for_mac()}</DownloadLink>
          <p>{m.download_requirements()}</p>
        </div>
      </section>
    </main>
    <Footer />
  </div>;
}

/** /de/ueber-clemii. */
export function GermanAboutPage() {
  return <AboutPage lang="de" />;
}
