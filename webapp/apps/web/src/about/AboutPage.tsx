// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { siApple, siDiscord, siGithub } from "simple-icons";
import { useEffect } from "react";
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
import peeking from "../media/mascot/clemii-peeking.webp";
import photoBike from "../media/about/clemens-bike.webp";
import photoWaterfall from "../media/about/clemens-waterfall.webp";
import "./about.css";

const maker = "clemens-kressmann" as const;

/** A chevron that grows a shaft on hover and becomes an arrow, the page's one link sign. */
function Arrow() {
  return <svg className="about-arrow" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path className="about-arrow-shaft" d="M2 8h9" /><path d="M7 4l4 4-4 4" /></svg>;
}

/** A brother's ribbon, as the logo paints it: his colours from his head to his cape's tip. */
function Ribbon({ colours }: { colours: string[] }) {
  return <span className="about-ribbon" aria-hidden="true" style={{ background: `linear-gradient(135deg, ${colours.join(", ")})` }} />;
}

/** Sections rise into view as they are scrolled to. Without script, or with Reduce Motion, they simply stand. */
function useReveal() {
  useEffect(() => {
    if (!("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const page = document.querySelector(".about-page");
    const targets = [...document.querySelectorAll<HTMLElement>(".about-page [data-reveal]")].filter((element) => element.getBoundingClientRect().top > innerHeight);
    if (!page || !targets.length) return;
    page.classList.add("about-motion");
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting) { entry.target.classList.add("is-in"); observer.unobserve(entry.target); }
    }, { rootMargin: "0px 0px -12% 0px" });
    for (const target of targets) { target.classList.add("is-waiting"); observer.observe(target); }
    return () => observer.disconnect();
  }, []);
}

/** The about page; `/about` in English and `/de/ueber-clemii` in German share one design. */
export function AboutPage({ lang = "en" }: { lang?: SiteLanguage }) {
  const author = blogAuthors[maker];
  // A profile page exists only for a language whose blog has articles.
  const profile = [authorPath(lang, maker), authorPath("en", maker)].find((path) => sitePages[path]);
  const privacy = lang === "de" ? "/de/datenschutz" : "/datenschutz";
  const email = legalConfig.operator.email;
  const values = [
    { title: m.about_value_yours_title(), body: m.about_value_yours_body() },
    { title: m.about_value_open_title(), body: m.about_value_open_body(), link: { href: communityLinks.github, label: m.about_principle_open_link_short(), external: true } },
    { title: m.about_value_honest_title(), body: m.about_value_honest_body(), link: { href: privacy, label: m.about_value_honest_link() } },
    { title: m.about_value_craft_title(), body: m.about_value_craft_body() },
  ];
  useReveal();
  return <div className="about-page">
    <DocumentMetadata {...sitePages[aboutPaths[lang]]!} />
    <Header />
    <main id="main">
      <section className="about-hero" aria-labelledby="about-title">
        <h1 id="about-title">{m.about_title().split("\n").map((line, index) => index === 0 ? <span key={index}>{line}</span> : <span key={index} className="about-title-accent">{line}</span>)}</h1>
        <p className="about-lead">{m.about_lead()}</p>
        <figure className="about-stage">
          <span className="about-globe" aria-hidden="true" />
          <span className="about-orbit" aria-hidden="true" />
          <img src={brothers} srcSet={`${brothersSmall} 560w, ${brothers} 960w`} sizes="(max-width: 760px) calc(100vw - 48px), 760px" width="960" height="639" alt={m.about_art_alt()} fetchPriority="high" />
        </figure>
      </section>

      <section className="about-values" aria-labelledby="about-values-title">
        <div className="about-values-intro">
          <h2 id="about-values-title">{m.about_values_title()}</h2>
          <p>{m.about_purpose_body()}</p>
        </div>
        <ul>
          {values.map((value) => <li key={value.title} data-reveal>
            <h3>{value.title}</h3>
            <p>{value.body}</p>
            {value.link && <a href={value.link.href} {...(value.link.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{value.link.label}<Arrow /></a>}
          </li>)}
        </ul>
      </section>

      <section className="about-vision" aria-labelledby="about-vision-title">
        <span className="about-stars" aria-hidden="true" />
        <div className="about-vision-inner" data-reveal>
          <h2 id="about-vision-title" className="about-vision-goal">{m.about_vision_goal()}</h2>
          <p className="about-vision-body">{m.about_vision_body()}</p>
        </div>
        <div className="about-horizon" aria-hidden="true">
          <span className="about-planet" />
          <img className="about-vision-crew" src={brothers} width="960" height="639" alt="" loading="lazy" decoding="async" />
        </div>
      </section>

      <section className="about-brothers" aria-labelledby="about-brothers-title">
        <div className="about-brothers-inner" data-reveal>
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

      <section className="about-maker" aria-labelledby="about-maker-title" data-reveal>
        <div className="about-photos">
          <figure className="about-polaroid about-polaroid-back"><img src={author.image} width="192" height="192" alt="" loading="lazy" decoding="async" /></figure>
          <figure className="about-polaroid about-polaroid-mid"><img src={photoBike} width="360" height="360" alt={m.about_photo_bike_alt()} loading="lazy" decoding="async" /></figure>
          <figure className="about-polaroid about-polaroid-front"><img src={photoWaterfall} width="600" height="600" alt={m.about_photo_waterfall_alt()} loading="lazy" decoding="async" /></figure>
          <ClemiiAvatar className="about-sticker about-sticker-small" />
          <ClemiiAvatar className="about-sticker about-sticker-big" brother="big" />
        </div>
        <div className="about-maker-letter">
          <h2 id="about-maker-title">{m.about_maker_title()}</h2>
          <p className="about-maker-note">{m.about_maker_note()}</p>
          <p className="about-maker-links">
            {author.sameAs.map((link) => <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer me">{link.label}<Arrow /></a>)}
            {profile && <a href={profile}>{m.about_maker_author_page()}<Arrow /></a>}
          </p>
        </div>
      </section>

      <section className="about-join" aria-labelledby="about-involved-title">
        <div className="about-join-intro" data-reveal>
          <h2 id="about-involved-title"><Lines text={m.about_involved_title()} /></h2>
          <p>{m.about_involved_body()}</p>
        </div>
        <ul className="about-join-links">
          <li data-reveal><a href={communityLinks.discord} target="_blank" rel="noopener noreferrer"><img src="/media/releases/clemii-waving.webp" width="1200" height="630" alt="" loading="lazy" decoding="async" /><span className="about-join-text"><strong><svg viewBox="0 0 24 24" aria-hidden="true"><path d={siDiscord.path} fill="currentColor" /></svg>{m.about_involved_discord_title()}</strong><span>{m.about_involved_discord_body()}</span></span></a></li>
          <li data-reveal><a href={communityLinks.issues} target="_blank" rel="noopener noreferrer"><img src="/media/releases/big-presenting.webp" width="1200" height="630" alt="" loading="lazy" decoding="async" /><span className="about-join-text"><strong><svg viewBox="0 0 24 24" aria-hidden="true"><path d={siGithub.path} fill="currentColor" /></svg>{m.about_involved_issues_title()}</strong><span>{m.about_involved_issues_body()}</span></span></a></li>
          <li data-reveal><a href={`mailto:${email}`}><img src="/media/releases/clemii-listening.webp" width="1200" height="630" alt="" loading="lazy" decoding="async" /><span className="about-join-text"><strong><svg className="about-mail" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3" stroke="currentColor" strokeWidth="1.6" /><path d="m4 7 8 6 8-6" stroke="currentColor" strokeWidth="1.6" /></svg>{m.about_involved_contact_title()}</strong><span>{email}</span></span></a></li>
        </ul>
      </section>

      <section className="about-final" aria-labelledby="about-final-title">
        <div className="about-final-card" data-reveal>
          <img className="about-peek" src={peeking} width="800" height="760" alt="" loading="lazy" decoding="async" />
          <h2 id="about-final-title">{m.about_final_title()}</h2>
          <p>{m.about_final_body()}</p>
          <DownloadLink variant="custom" className="about-download-button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={siApple.path} fill="currentColor" /></svg>{m.download_for_mac()}</DownloadLink>
          <span className="about-final-req">{m.download_requirements()}</span>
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
