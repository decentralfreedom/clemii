// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { encodeWav } from "../../mic-test/mic-engine";
import { m } from "../../paraglide/messages";
import { modelSampleRate } from "./audio";
import { clockTime, type Word } from "./formats";
import { findVoicesOnServer } from "./speech-client";
import { Tape } from "./Tape";
import { paragraphs, plainText, rename, subtitles, timedText, type People } from "./transcript";
import { groupVoices, hearVoices, wordPeople } from "./voices";

/** What is on the page: every word, timed on the sound it came from. */
export type Transcript = { words: Word[]; samples: Float32Array; name: string };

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

/** Names a person everywhere at once. Choosing somebody else's name makes the two one. */
function NameDialog({ name, others, onName, onClose }: { name: string; others: string[]; onName: (name: string) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null);
  const titleId = useId();
  useEffect(() => { dialog.current!.showModal(); input.current!.select(); }, []);
  const submit = (event: FormEvent) => { event.preventDefault(); const value = input.current!.value.trim().slice(0, 60); if (value) onName(value); };
  return <dialog ref={dialog} className="ton-sure" aria-labelledby={titleId} onClose={onClose}>
    <form onSubmit={submit}>
      <h2 id={titleId}>{m.ton_name_title({ name })}</h2>
      <input ref={input} type="text" defaultValue={name} maxLength={60} autoComplete="off" aria-label={m.ton_name_label()} />
      {others.length > 0 && <><p>{m.ton_name_same()}</p><div className="ton-others">{others.map((other) => <button key={other} type="button" className="ton-button" onClick={() => onName(other)}>{other}</button>)}</div></>}
      <div>
        <button type="button" className="ton-button" onClick={() => dialog.current?.close()}>{m.att_cancel()}</button>
        <button type="submit" className="ton-button is-main">{m.ton_name_save()}</button>
      </div>
    </form>
  </dialog>;
}

/** One paragraph; `now` is the word being played, if it is in here, so only two paragraphs render as it moves. */
const Paragraph = memo(function Paragraph({ from, words, now, onSeek, person, name, onName }: {
  from: number; words: Word[]; now: number | undefined; onSeek: (seconds: number) => void; person: number | undefined; name: string | undefined; onName: (person: number) => void;
}) {
  const start = words[0]!.start;
  return <div className={name === undefined ? "ton-part" : "ton-part is-named"}>
    {name !== undefined && <button type="button" className="ton-name" aria-label={m.ton_rename({ name })} onClick={() => onName(person!)}>{name}</button>}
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
  const [copied, setCopied] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [clock, setClock] = useState(0);
  const [now, setNow] = useState<number>();
  /** The people, and the words they belong to; new words need a new search. */
  const [found, setFound] = useState<{ words: Word[]; people: People }>();
  /** How far the search for voices is, in percent; undefined while there is none. */
  const [searching, setSearching] = useState<number>();
  const [note, setNote] = useState<string>();
  const [naming, setNaming] = useState<number>();
  const search = useRef<AbortController>(undefined);
  // After "Keep recording" the old people do not cover the new words: the text stands without them until they are found again.
  const shown = found?.words === words ? found.people : undefined;
  const parts = useMemo(() => paragraphs(words, shown), [words, shown]);
  const place = useRef<(seconds: number) => void>(undefined);
  const player = useRef<{ context: AudioContext; buffer?: { of: Float32Array; sound: AudioBuffer }; source?: AudioBufferSourceNode; from: number; began: number }>(undefined);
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
    // Copied once: an hour is 230 MB, too much to copy for every jump.
    if (current.buffer?.of !== samples) {
      const sound = current.context.createBuffer(1, samples.length, modelSampleRate);
      sound.getChannelData(0).set(samples);
      current.buffer = { of: samples, sound };
    }
    const source = current.context.createBufferSource();
    source.buffer = current.buffer.sound;
    source.connect(current.context.destination);
    source.onended = () => { silence(); setPlaying(false); show(0); };
    current.source = source;
    current.from = from >= seconds - 0.1 ? 0 : from;
    current.began = current.context.currentTime;
    source.start(0, current.from);
    setPlaying(true);
  }, [samples, seconds, show]);
  const pause = () => { silence(); setPlaying(false); };
  /** The needle follows the hand in silence; the sound goes on where it is let go. */
  const wasPlaying = useRef(false);
  const drag = useCallback((time: number) => { if (player.current?.source) { wasPlaying.current = true; silence(); } show(time); }, [show]);
  const seek = useCallback((time: number) => { show(time); if (player.current?.source || wasPlaying.current) play(time); wasPlaying.current = false; }, [play, show]);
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

  const tell = useCallback(async () => {
    const control = new AbortController();
    search.current?.abort();
    search.current = control;
    setNote(undefined);
    setSearching(0);
    try {
      const voices = await hearVoices(samples, findVoicesOnServer, control.signal, (share) => setSearching(Math.min(99, Math.floor(share * 100))));
      if (control.signal.aborted) return;
      const of = wordPeople(words, voices, groupVoices(voices)), count = Math.max(0, ...of) + 1;
      // Names already given stay with their number.
      setFound((old) => count < 2 ? undefined : { words, people: { of, names: Array.from({ length: count }, (_, index) => old?.people.names[index] ?? m.ton_person({ number: String(index + 1) })) } });
      setNote(count < 2 ? m.ton_people_one() : m.ton_people_check());
    } catch {
      if (!control.signal.aborted) setNote(m.ton_people_error());
    } finally {
      if (search.current === control) setSearching(undefined);
    }
  }, [samples, words]);
  useEffect(() => () => search.current?.abort(), []);
  // Recording went on after people were told apart: tell them apart in all of it.
  useEffect(() => { if (found && found.words !== words) void tell(); }, [found, tell, words]);

  const file = (content: BlobPart, type: string, extension: string) => () => { taken.current = true; save(new Blob([content], { type }), `${name}.${extension}`); };
  return <section className="ton-reader" aria-label={m.att_transcript_label()}>
    <header className="ton-bar">
      <button type="button" className="ton-button" onClick={() => { if (taken.current) onNew(); else sure.current?.showModal(); }}>{m.ton_new()}</button>
      <button type="button" className="ton-button" onClick={() => { pause(); onMore(); }}><i className="ton-dot" />{m.ton_more()}</button>
      {!shown && <button type="button" className="ton-button" disabled={searching !== undefined} onClick={() => void tell()}>{searching === undefined ? m.ton_people() : `${m.ton_people_searching()} ${searching} %`}</button>}
      <span className="ton-gap" />
      <SaveMenu items={[
        { label: m.live_save_txt(), run: file(`${plainText(words, shown)}\n`, "text/plain;charset=utf-8", "txt") },
        { label: shown ? m.ton_save_people() : m.ton_save_times(), run: file(`${timedText(words, shown)}\n`, "text/plain;charset=utf-8", "txt") },
        { label: m.live_save_srt(), run: file(subtitles(words, shown), "application/x-subrip;charset=utf-8", "srt") },
        { label: m.live_save_wav(), run: () => file(encodeWav(samples, modelSampleRate), "audio/wav", "wav")() },
      ]} />
      <button type="button" className="ton-button is-main" onClick={() => { void navigator.clipboard?.writeText(plainText(words, shown)).then(() => { taken.current = true; setCopied(true); }, () => {}); }}>{copied ? m.att_copied() : m.att_copy()}</button>
    </header>
    <p className="ton-note" role="status">{note}</p>
    <div className="ton-text">
      {parts.map((part, index) => <Paragraph key={part.from} from={part.from} words={part.words} onSeek={listen} person={part.person} name={shown && part.person !== undefined && part.person !== parts[index - 1]?.person ? shown.names[part.person] : undefined} onName={setNaming}
        now={now !== undefined && now >= part.from && now < part.from + part.words.length ? now : undefined} />)}
    </div>
    <footer className="ton-player">
      <Tape samples={samples} place={place} onSeek={seek} onDrag={drag} />
      <div>
        <button type="button" className="ton-play" aria-label={playing ? m.ton_pause() : m.ton_play()} onClick={() => playing ? pause() : play(at.current)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d={playing ? "M4 3h4v14H4zM12 3h4v14h-4z" : "M5 2.5v15l13-7.5z"} /></svg>
        </button>
        <span className="ton-clock">{clockTime(clock)} / {clockTime(seconds)}</span>
      </div>
    </footer>
    {naming !== undefined && shown && <NameDialog key={naming} name={shown.names[naming]!} others={shown.names.filter((_, index) => index !== naming && shown.of.includes(index))}
      onClose={() => setNaming(undefined)} onName={(value) => { setFound({ words, people: rename(shown, naming, value) }); setNaming(undefined); }} />}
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
