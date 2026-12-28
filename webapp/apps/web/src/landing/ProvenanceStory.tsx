import { artwork } from "../media/artwork";
import { Lines } from "../i18n/Lines";
import { verifiedMessagesPaths } from "../../shared/site";
import { m } from "../paraglide/messages";
import { getLocale } from "../paraglide/runtime";
import "./provenance.css";

const pressSource = "https://commons.wikimedia.org/wiki/File:Buchdrucker-1568.png";

function PrintingPress({ decorative = false }: { decorative?: boolean }) {
  const image = decorative ? artwork.printingPressEcho : artwork.printingPress;
  return <img
    src={image.src}
    srcSet={image.srcSet}
    sizes="(max-width: 760px) 65vw, 420px"
    width="751" height="879" loading="lazy" decoding="async" fetchPriority="low"
    alt={decorative ? "" : m.provenance_alt()}
  />;
}

/** An editorial collage, not a live verification result or an identity claim. */
export function ProvenanceStory() {
  return <section className="story-provenance" aria-labelledby="provenance-title">
    <div className="provenance-inner">
      <div className="provenance-opening">
        <h2 id="provenance-title"><Lines text={m.provenance_title()} /></h2>
        <div className="provenance-intro">
          <p><Lines text={m.provenance_body()} /></p>
        </div>
      </div>

      <figure className="provenance-figure">
        <div className="provenance-collage">
          <div className="press-art"><PrintingPress /></div>
          <div className="press-echo" aria-hidden="true"><PrintingPress decorative /></div>

          <div className="provenance-noise" aria-hidden="true">
            <span className="noise-repost">{m.provenance_noise_repost()}</span>
            <span className="noise-human">{m.provenance_noise_human()}</span>
            <span className="noise-machine">{m.provenance_noise_machine()}</span>
            <span className="noise-question"><span>{m.provenance_noise_question_1()}</span><span>{m.provenance_noise_question_2()}</span></span>
            <span className="noise-copy">{m.provenance_noise_copy()}</span>
            <span className="noise-bot">{m.provenance_noise_bot()}</span>
            <span className="noise-origin">{m.provenance_noise_origin()}</span>
          </div>

          <svg className="provenance-face" viewBox="0 0 240 300" fill="none" aria-hidden="true">
            <defs>
              <clipPath id="provenance-face-cut"><path d="M120 24C66 24 42 65 46 113L54 177C59 218 85 254 120 269C155 254 181 218 186 177L194 113C198 65 174 24 120 24Z" /></clipPath>
            </defs>
            <path className="face-outline" d="M120 24C66 24 42 65 46 113L54 177C59 218 85 254 120 269C155 254 181 218 186 177L194 113C198 65 174 24 120 24Z" />
            <g className="face-wire" clipPath="url(#provenance-face-cut)">
              <path d="M120 24V269M143 24V269M166 24V269M189 24V269M120 58H210M120 83H210M120 108H210M120 133H210M120 158H210M120 183H210M120 208H210M120 233H210" />
              <path d="M120 24 194 113 120 269M120 58 186 177 120 233M120 108 166 208M143 24 120 83 189 158" />
            </g>
            <g className="face-features">
              <path d="M65 121Q83 109 102 121M70 128Q83 136 96 128M111 138 102 176 115 180M89 209Q103 215 120 212M58 164Q70 183 86 188" />
              <path d="M138 119h28v11h-28zM132 207h28" />
            </g>
            <path className="face-offset" d="M181 67h35v15h-29M165 183h46v12h-49M40 94h25" />
          </svg>

          <svg className="provenance-thread" viewBox="0 0 1100 520" preserveAspectRatio="none" fill="none" aria-hidden="true">
            <path className="thread-echo" d="M80 277H340C460 277 430 112 565 112H875C1005 112 1020 365 865 365H675C590 365 550 395 550 462V520" />
            <path className="thread-main" d="M80 270H340C460 270 430 105 565 105H875C1005 105 1020 365 865 365H675C590 365 550 395 550 462V520" />
            <circle cx="80" cy="270" r="4" />
          </svg>
          <span className="press-imprint" aria-hidden="true">{m.provenance_imprint()}</span>
        </div>
        <figcaption className="art-credit provenance-credit">
          <a href={pressSource} target="_blank" rel="noreferrer">{m.provenance_credit_link()}</a>
          <span>{m.provenance_credit()}</span>
        </figcaption>
      </figure>

      <div className="provenance-resolution">
        <h3><Lines text={m.provenance_resolution()} /></h3>
        <a className="provenance-link" href={verifiedMessagesPaths[getLocale()]}>{m.provenance_link()}<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10" /></svg></a>
      </div>
    </div>
  </section>;
}
