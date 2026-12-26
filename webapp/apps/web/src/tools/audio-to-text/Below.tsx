// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// What the tool is good for, shown with its own parts, and the questions people ask. The pictures
// are decoration: the text beside each says the same.
import { useId, useRef, type ReactNode } from "react";
import { AppleIcon } from "../../components/AppleIcon";
import { DownloadLink } from "../../components/DownloadExperience";
import { m } from "../../paraglide/messages";

const frac = (value: number) => { const wave = Math.sin(value * 127.1) * 43758.5; return wave - Math.floor(wave); };
/** Bars that look like speech: short words with pauses between them. */
function Bars({ count, seed, height = 64 }: { count: number; seed: number; height?: number }) {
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

/**
 * A meeting on three lines, one for each person: their sound runs into the needle and leaves it as
 * their words, as in the strip at the top. Each turn is a column as wide as its sentence, so the
 * lines stay in step without measuring anything.
 */
function Meeting() {
  const people = ["Jana", "Emre", "Sofia"];
  const turns = [[0, m.show_meeting_1()], [1, m.show_meeting_2()], [2, m.show_meeting_3()], [0, m.show_meeting_4()], [1, m.show_meeting_5()]] as const;
  const run = (kind: "words" | "sound") => <div className="ton-run">{[0, 1, 2].map((copy) => <div key={copy}>
    {turns.map(([person, text], turn) => people.map((name, row) => row === person
      ? <span key={name + turn} style={{ gridArea: `${row + 1} / ${turn + 1}` }}>{text}{kind === "sound" && <Speech seed={turn * 90 + 7} />}</span>
      : kind === "sound" && <i key={name + turn} style={{ gridArea: `${row + 1} / ${turn + 1}` }} />))}
  </div>)}</div>;
  return <div className="ton-meeting" aria-hidden="true">
    <div className="ton-strip-words">{run("words")}</div>
    <div className="ton-strip-sound">{run("sound")}</div>
    {people.map((name) => <b key={name}>{name}</b>)}
    <i className="ton-needle" />
  </div>;
}
/** A sentence as sound: more bars than any sentence is wide, cut to its width. */
function Speech({ seed }: { seed: number }) {
  return <svg>{Array.from({ length: 160 }, (_, bar) => { const half = frac(seed + Math.floor(bar / 6)) < 0.14 ? 1 : 4 + frac(seed + bar * 1.7) * 24; return <path key={bar} d={`M${2 + bar * 7} ${30 - half | 0}V${30 + half | 0}`} />; })}</svg>;
}

export function Uses() {
  return <section className="ton-uses" aria-labelledby="att-uses">
    <h2 id="att-uses" className="att-live">{m.live_uses_title()}</h2>
    {/* The lines need no caption; the words are for those who cannot see them. */}
    <article className="ton-people">
      <h3 className="att-live">{m.show_people_title()}</h3>
      <p className="att-live">{m.show_people()}</p>
      <Meeting />
    </article>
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
    <h2 id="att-languages">{m.show_languages_title()}</h2>
    <p>{m.show_languages()}</p>
  </section>;
}

/** One question with its answer in a line; the whole answer opens over the page. It is in the HTML either way. */
function Question({ question, short, children }: { question: string; short: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return <div className="ton-question">
    <button type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
      <span>{question}</span> <strong>{short}</strong>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
    </button>
    <dialog ref={dialog} className="att-dialog" aria-labelledby={titleId} onClick={(event) => { if (event.target === dialog.current) dialog.current.close(); }}>
      <button className="att-dialog-close" type="button" aria-label={m.att_dialog_close()} onClick={() => dialog.current?.close()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
      <h3 id={titleId}>{question}</h3>
      <p>{children}</p>
    </dialog>
  </div>;
}

export function Questions({ items }: { items: Array<{ q: string; short: string; a: ReactNode }> }) {
  return <section className="ton-questions" aria-labelledby="att-faq">
    <h2 id="att-faq">{m.att_faq_title()}</h2>
    <div>{items.map((item) => <Question key={item.q} question={item.q} short={item.short}>{item.a}</Question>)}</div>
  </section>;
}

export function MacBand() {
  return <section className="ton-mac" aria-labelledby="att-mac">
    <h2 id="att-mac">{m.show_mac_title()}</h2>
    <p>{m.show_mac()}</p>
    <DownloadLink variant="custom" className="ton-button is-main"><AppleIcon />{m.show_mac_button()}</DownloadLink>
  </section>;
}
