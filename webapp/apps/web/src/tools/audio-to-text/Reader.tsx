// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { encodeWav } from "../../mic-test/mic-engine";
import { m } from "../../paraglide/messages";
import { modelSampleRate } from "./audio";
import { clockTime, cueWords, toSrt, type Word } from "./formats";
import { Tape } from "./Tape";

/** What is on the page: every word, timed on the sound it came from. */
export type Transcript = { words: Word[]; samples: Float32Array; name: string };

/** Words as paragraphs: a new one after a pause, or at a sentence's end once it gets long. */
export function paragraphs(words: Word[]) {
  const out: Array<{ from: number; words: Word[] }> = [];
  words.forEach((word, index) => {
    const before = words[index - 1], current = out.at(-1);
    const ended = before && /[.!?…]["')\]]?$/.test(before.text);
    if (!current || (ended && (word.start - before.end > 1.6 || word.start - current.words[0]!.start > 30))) out.push({ from: index, words: [word] });
    else current.words.push(word);
  });
  return out;
}
export const plainText = (words: Word[]) => paragraphs(words).map((part) => part.words.map((word) => word.text).join(" ")).join("\n\n");

/** Saves a file through a temporary link; a download is a navigation, not a request. */
function save(content: Blob, name: string) {
  const url = URL.createObjectURL(content), link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Saving as a menu that opens over the page and closes with Escape, a choice or a click elsewhere. */
function SaveMenu({ items }: { items: Array<{ label: string; run: () => void }> }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    addEventListener("pointerdown", outside);
    return () => removeEventListener("pointerdown", outside);
  }, [open]);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  const onKey = (event: KeyboardEvent) => {
    if (!open) return;
    if (event.key === "Escape") return close();
    if (event.key === "Tab") return setOpen(false);
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const buttons = [...root.current!.querySelectorAll<HTMLButtonElement>("[role=menuitem]")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement) + (event.key === "ArrowDown" ? 1 : -1);
    buttons[(at + buttons.length) % buttons.length]?.focus();
  };
  return <div className="ton-save" ref={root} onKeyDown={onKey}>
    <button ref={trigger} type="button" className="ton-button" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen(!open)}>{m.live_save()}</button>
    {open && <div className="ton-menu" role="menu" id={menuId} aria-label={m.live_save()}>
      {items.map((item) => <button key={item.label} type="button" role="menuitem" onClick={() => { item.run(); close(); }}>{item.label}</button>)}
    </div>}
  </div>;
}

/** One paragraph; `now` is the word being played, if it is in here, so only two paragraphs render as it moves. */
const Paragraph = memo(function Paragraph({ from, words, now, onSeek }: { from: number; words: Word[]; now: number | undefined; onSeek: (seconds: number) => void }) {
  const start = words[0]!.start;
  return <div className="ton-part">
    <button type="button" className="ton-stamp" aria-label={m.ton_play_from({ time: clockTime(start) })} onClick={() => onSeek(start)}>{clockTime(start)}</button>
    <p onClick={(event) => { const at = (event.target as HTMLElement).dataset.at; if (at && !getSelection()?.toString()) onSeek(Number(at)); }}>
      {words.map((word, index) => <span key={index}><span data-at={word.start} className={from + index === now ? "is-now" : undefined}>{word.text}</span>{index < words.length - 1 && " "}</span>)}
    </p>
  </div>;
});

/** The finished text with its sound: read, listen to any place, copy, save. */
export function Reader({ transcript, onMore, onNew }: { transcript: Transcript; onMore: () => void; onNew: () => void }) {
  const { words, samples, name } = transcript;
  const seconds = samples.length / modelSampleRate;
  const parts = useMemo(() => paragraphs(words), [words]);
  const [copied, setCopied] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [clock, setClock] = useState(0);
  const [now, setNow] = useState<number>();
  const place = useRef<(seconds: number) => void>(undefined);
  const player = useRef<{ context: AudioContext; source?: AudioBufferSourceNode; from: number; began: number }>(undefined);
  const at = useRef(0);
  const sure = useRef<HTMLDialogElement>(null);
  const taken = useRef(false);
  const sureId = useId();

  const show = useCallback((time: number) => {
    at.current = time;
    place.current?.(time);
    setClock(Math.floor(time));
    // The last word begun, and none in a long silence after it.
    let low = 0, high = words.length;
    while (low < high) { const middle = (low + high) >> 1; if (words[middle]!.start <= time + 0.02) low = middle + 1; else high = middle; }
    setNow(low ? low - 1 : undefined);
  }, [words]);
  const silence = () => {
    const source = player.current?.source;
    if (!source) return;
    player.current!.source = undefined;
    source.onended = null;
    source.stop();
    source.disconnect();
  };
  const play = useCallback((from: number) => {
    const current = player.current ??= { context: new AudioContext(), from: 0, began: 0 };
    silence();
    void current.context.resume();
    const buffer = current.context.createBuffer(1, samples.length, modelSampleRate);
    buffer.getChannelData(0).set(samples);
    const source = current.context.createBufferSource();
    source.buffer = buffer;
    source.connect(current.context.destination);
    source.onended = () => { silence(); setPlaying(false); show(0); };
    current.source = source;
    current.from = from >= seconds - 0.1 ? 0 : from;
    current.began = current.context.currentTime;
    source.start(0, current.from);
    setPlaying(true);
  }, [samples, seconds, show]);
  const pause = () => { silence(); setPlaying(false); };
  const seek = useCallback((time: number) => { show(time); if (player.current?.source) play(time); }, [play, show]);
  const listen = useCallback((time: number) => { show(time); play(time); }, [play, show]);
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function follow() {
      const current = player.current;
      if (current?.source) show(Math.min(seconds, current.from + current.context.currentTime - current.began));
      frame = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, seconds, show]);
  useEffect(() => () => { silence(); void player.current?.context.close().catch(() => {}); player.current = undefined; }, []);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 1800); return () => clearTimeout(timer); }, [copied]);
  useEffect(() => { taken.current = false; }, [words]);

  const file = (content: BlobPart, type: string, extension: string) => () => { taken.current = true; save(new Blob([content], { type }), `${name}.${extension}`); };
  return <section className="ton-reader" aria-label={m.att_transcript_label()}>
    <header className="ton-bar">
      <button type="button" className="ton-button" onClick={() => { if (taken.current) onNew(); else sure.current?.showModal(); }}>{m.ton_new()}</button>
      <button type="button" className="ton-button" onClick={onMore}><i className="ton-dot" />{m.ton_more()}</button>
      <span className="ton-gap" />
      <SaveMenu items={[
        { label: m.live_save_txt(), run: file(`${plainText(words)}\n`, "text/plain;charset=utf-8", "txt") },
        { label: m.live_save_srt(), run: file(toSrt(cueWords(words)), "application/x-subrip;charset=utf-8", "srt") },
        { label: m.live_save_wav(), run: () => file(encodeWav(samples, modelSampleRate), "audio/wav", "wav")() },
      ]} />
      <button type="button" className="ton-button is-main" onClick={() => { void navigator.clipboard?.writeText(plainText(words)).then(() => { taken.current = true; setCopied(true); }, () => {}); }}>{copied ? m.att_copied() : m.att_copy()}</button>
    </header>
    <div className="ton-text">
      {parts.map((part) => <Paragraph key={part.from} from={part.from} words={part.words} onSeek={listen}
        now={now !== undefined && now >= part.from && now < part.from + part.words.length ? now : undefined} />)}
    </div>
    <footer className="ton-player">
      <Tape samples={samples} place={place} onSeek={seek} />
      <div>
        <button type="button" className="ton-play" aria-label={playing ? m.ton_pause() : m.ton_play()} onClick={() => playing ? pause() : play(at.current)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d={playing ? "M4 3h4v14H4zM12 3h4v14h-4z" : "M5 2.5v15l13-7.5z"} /></svg>
        </button>
        <span className="ton-clock">{clockTime(clock)} / {clockTime(seconds)}</span>
      </div>
    </footer>
    <dialog ref={sure} className="ton-sure" aria-labelledby={sureId}>
      <h2 id={sureId}>{m.ton_sure_title()}</h2>
      <p>{m.ton_sure_body()}</p>
      <div>
        <button type="button" className="ton-button" onClick={() => sure.current?.close()}>{m.att_cancel()}</button>
        <button type="button" className="ton-button is-main" onClick={onNew}>{m.ton_sure_yes()}</button>
      </div>
    </dialog>
  </section>;
}
