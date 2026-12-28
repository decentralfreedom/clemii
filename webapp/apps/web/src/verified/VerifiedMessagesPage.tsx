import { DocumentMetadata } from "../components/DocumentMetadata";
import { DownloadLink } from "../components/DownloadExperience";
import { DownloadIcon } from "../components/icons/DownloadIcon";
import { Header } from "../layout/Header";
import { Footer } from "../layout/Footer";
import brothers from "../media/mascot/brothers-question.webp";
import brothersSmall from "../media/mascot/brothers-question-small.webp";
import { sitePages, verifiedMessagesPaths, type SiteLanguage } from "../../shared/site";
import { Lines } from "../i18n/Lines";
import { m } from "../paraglide/messages";
import { MessageStory } from "./MessageStory";
import "./verified-editorial.css";

/** Verified Messages explained; `/verified-messages` in English and `/de/verified-messages` in German share one design. */
export function VerifiedMessagesPage({ lang = "en" }: { lang?: SiteLanguage }) {
  return <div className="verified-editorial">
    <DocumentMetadata {...sitePages[verifiedMessagesPaths[lang]]!} />
    <a className="vm-skip" href="#vm-main">{m.skip_to_content()}</a>
    <Header currentPage="verified-messages" navigationLabel={m.vm_nav_label()} />

    <main id="vm-main">
      <section className="vm-opening" aria-labelledby="vm-title">
        <div className="vm-opening-inner">
          <div className="vm-opening-copy">
            <h1 id="vm-title"><Lines text={m.vm_title()} /></h1>
            <p className="vm-opening-thought">{m.vm_lead()}</p>
          </div>
          {/* Is it a real person? The big brother turns and points at clemii, examining; clemii listens. Behind
              them the logo's globe, cut into displaced bands like a feed you can't quite trust. */}
          <figure className="vm-portrait-figure">
            <div className="vm-portrait-art">
              <div className="vm-portrait-orbit" aria-hidden="true" />
              <div className="vm-matrix" aria-hidden="true">{["0101 1100 0010 1011", m.vm_matrix_words()].map((line, i) => <span key={i}>{line}<br />{line}<br />{line}<br />{line}<br />{line}</span>)}</div>
              <div className="vm-globe" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <span key={i} />)}</div>
              <img className="vm-brothers" src={brothers} srcSet={`${brothersSmall} 560w, ${brothers} 960w`} sizes="(max-width: 760px) 86vw, 520px" width="960" height="663" fetchPriority="high" decoding="async" alt={m.vm_brothers_alt()} />
              <span className="vm-question-one" aria-hidden="true">{m.vm_question_one()}</span>
              <span className="vm-question-two" aria-hidden="true">{m.vm_question_two()}</span>
            </div>
          </figure>
        </div>
      </section>

      <MessageStory />

      <section className="vm-finale" aria-labelledby="vm-finale-title">
        <h2 id="vm-finale-title"><Lines text={m.vm_final_title()} /></h2>
        <DownloadLink variant="custom" className="vm-download"><DownloadIcon />{m.vm_download()}</DownloadLink>
        <p>{m.vm_optional()}</p>
      </section>
    </main>
    <Footer />
  </div>;
}

/** /de/verified-messages; the router renders it in German by its address. */
export function GermanVerifiedMessagesPage() {
  return <VerifiedMessagesPage lang="de" />;
}
