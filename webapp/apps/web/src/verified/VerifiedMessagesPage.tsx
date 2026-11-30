import { DocumentMetadata } from "../components/DocumentMetadata";
import { DownloadLink } from "../components/DownloadExperience";
import { DownloadIcon } from "../components/icons/DownloadIcon";
import { Header } from "../layout/Header";
import { Footer } from "../layout/Footer";
import brothers from "../media/mascot/brothers-question.webp";
import brothersSmall from "../media/mascot/brothers-question-small.webp";
import { MessageStory } from "./MessageStory";
import "./verified-editorial.css";

export function VerifiedMessagesPage() {
  return <div className="verified-editorial">
    <DocumentMetadata title="Give your words a verifiable history - clemii" description="Record in clemii. Keep the recorded time and edits. Share a private link so someone else can verify the signed message history." canonicalPath="/verified-messages" />
    <a className="vm-skip" href="#vm-main">Skip to content</a>
    <Header currentPage="verified-messages" navigationLabel="Verified Messages navigation" />

    <main id="vm-main">
      <section className="vm-opening" aria-labelledby="vm-title">
        <div className="vm-opening-inner">
          <div className="vm-opening-copy">
            <h1 id="vm-title">Make your voice<br />more than a post.</h1>
            <p className="vm-opening-thought">In a feed full of bots and AI, share more than words. Let people check how your message began and what changed.</p>
          </div>
          {/* Is it a real person? The big brother weighs it, a hand at his chin; clemii listens. Behind
              them the logo's globe, cut into displaced bands like a feed you can't quite trust. */}
          <figure className="vm-portrait-figure">
            <div className="vm-portrait-art">
              <div className="vm-portrait-orbit" aria-hidden="true" />
              <div className="vm-matrix" aria-hidden="true">{["0101 1100 0010 1011", "copy / voice / copy", "1010 0011 0101 1010", "source ? source ?", "0110 0101 1100 0011"].map((line, i) => <span key={i}>{line}<br />{line}<br />{line}<br />{line}<br />{line}</span>)}</div>
              <div className="vm-globe" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <span key={i} />)}</div>
              <img className="vm-brothers" src={brothers} srcSet={`${brothersSmall} 560w, ${brothers} 960w`} sizes="(max-width: 760px) 86vw, 520px" width="960" height="654" fetchPriority="high" decoding="async" alt="clemii's two superhero brothers: the big one, a hand at his chin, wonders; clemii, the little one with the headset, listens." />
              <span className="vm-question-one" aria-hidden="true">a person?</span>
              <span className="vm-question-two" aria-hidden="true">an imitation?</span>
            </div>
          </figure>
        </div>
      </section>

      <MessageStory />

      <section className="vm-finale" aria-labelledby="vm-finale-title">
        <h2 id="vm-finale-title">Your voice can<br />change the story.</h2>
        <DownloadLink variant="custom" className="vm-download"><DownloadIcon />Download clemii</DownloadLink>
        <p>Verified Messages are optional.</p>
      </section>
    </main>
    <Footer />
  </div>;
}
