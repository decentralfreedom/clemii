// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// What the tool is good for, shown with its own parts, and the questions people ask. The pictures
// are decoration: the text beside each says the same.
import type { ReactNode } from "react";
import flags from "./flags.svg?no-inline";
import { AppleIcon } from "../../components/AppleIcon";
import { DownloadLink } from "../../components/DownloadExperience";
import { m } from "../../paraglide/messages";

const frac = (value: number) => { const wave = Math.sin(value * 127.1) * 43758.5; return wave - Math.floor(wave); };
/** Bars that look like speech: short words with pauses between them. */
export function Bars({ count, seed, height = 64 }: { count: number; seed: number; height?: number }) {
  const path = Array.from({ length: count }, (_, index) => {
    const quiet = frac(seed + Math.floor(index / 7)) < 0.18, half = quiet ? 0.5 : 3 + frac(seed + index * 1.7) * (height / 2 - 5);
    return `M${index * 6 + 2} ${(height / 2 - half).toFixed(1)}V${(height / 2 + half).toFixed(1)}`;
  }).join("");
  return <svg className="ton-bars" viewBox={`0 0 ${count * 6 - 2} ${height}`} preserveAspectRatio="none"><path d={path} /></svg>;
}

function Panel({ kind, title, text, children }: { kind: string; title: string; text: string; children: ReactNode }) {
  return <article className={`ton-panel is-${kind}`}>
    <div className="ton-picture" aria-hidden="true">{children}</div>
    <h3>{title}</h3>
    <p>{text}</p>
  </article>;
}

export function Uses() {
  return <section className="ton-uses" aria-labelledby="att-uses">
    <h2 id="att-uses" className="att-live">{m.live_uses_title()}</h2>
    <Panel kind="speak" title={m.live_speak_title()} text={m.live_speak()}>
      <span>{m.show_speak_before()}</span>
      <strong>{m.show_speak_now()} <i>{m.show_speak_open()}</i></strong>
    </Panel>
    <Panel kind="memo" title={m.live_memo_title()} text={m.live_memo()}>
      {["m4a", "mp3", "wav"].map((type, index) => <div key={type}><b>.{type}</b><Bars count={44} seed={index * 60 + 5} /></div>)}
    </Panel>
    <Panel kind="again" title={m.show_again_title()} text={m.show_again()}>
      <strong>{m.show_again_before()} <em>{m.show_again_word()}</em> {m.show_again_after()}</strong>
      <div className="ton-show-tape"><Bars count={84} seed={311} /><i className="ton-needle" /></div>
    </Panel>
    <Panel kind="video" title={m.live_video_title()} text={m.live_video()}>
      <div><svg viewBox="0 0 320 180" preserveAspectRatio="none"><path d="M0 118 78 62l58 46 52-68 132 92v48H0z" /><path d="M0 146 110 104l92 40 118-30v66H0z" /></svg><span>{m.show_video_line()}</span></div>
    </Panel>
  </section>;
}

export function Languages() {
  return <section className="ton-languages" aria-labelledby="att-languages">
    <ul>{m.show_languages().split(", ").map((entry) => {
      const [flag, name] = entry.split(" ");
      return <li key={flag}><svg aria-hidden="true"><use href={`${flags}#${flag}`} /></svg>{name}</li>;
    })}</ul>
    <h2 id="att-languages">{m.show_languages_title()}</h2>
    <p>{m.show_languages_text()}</p>
  </section>;
}

/** One question with its answer in a line; it opens in place to the whole answer. */
function Question({ question, short, children }: { question: string; short: string; children: ReactNode }) {
  return <details className="ton-question">
    <summary>
      <h3>{question}</h3> <strong>{short}</strong>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /><path d="M12 5v14" /></svg>
    </summary>
    <p>{children}</p>
  </details>;
}

export function Questions({ title, items }: { title: string; items: Array<{ q: string; short: string; a: ReactNode }> }) {
  return <section className="ton-questions" aria-labelledby="att-faq">
    <h2 id="att-faq">{title}</h2>
    <div>{items.map((item) => <Question key={item.q} question={item.q} short={item.short}>{item.a}</Question>)}</div>
  </section>;
}

export function MacBand() {
  return <section className="ton-mac" aria-labelledby="att-mac">
    <h2 id="att-mac">{m.show_mac_title()}</h2>
    <p>{m.show_mac()}</p>
    <DownloadLink variant="custom" className="ton-button is-main"><AppleIcon />{m.download_for_mac()}</DownloadLink>
  </section>;
}
