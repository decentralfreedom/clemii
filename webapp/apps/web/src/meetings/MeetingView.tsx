// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { assignPeople, rename, retime, wordsOf, type TranscriptDocument, type Turn, type Word } from "@clemii/transcript";
import { clockTime, toMarkdown, toPlainText, toSubtitles, toTimedText } from "@clemii/transcript/export";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { freeSeconds } from "../../shared/transcription";
import { encodeWav } from "../mic-test/mic-engine";
import { m } from "../paraglide/messages";
import { getLocale } from "../paraglide/runtime";
import { findVoicesOnServer } from "../tools/audio-to-text/speech-client";
import { Tape } from "../tools/audio-to-text/Tape";
import { groupVoices, hearVoices, wordPeople } from "../tools/audio-to-text/voices";
import { GetClemii, NameDialog, save, ShareMenu, SummaryDialog } from "./controls";
import { Editable } from "./Editable";
import { placesOf } from "./find";
import { meetings, soundRate, toSamples, type Kept, type Sound } from "./store";

const said = (words: Word[]) => words.map((word) => word.text).join(" ");
/** The colour of a person: the same everywhere on the page, and the same as in clemii for Mac. */
const colour = (document: TranscriptDocument, person: string) => `var(--voice-${Object.keys(document.people).indexOf(person) % 8})`;
const dateLine = (created: string) => new Date(created).toLocaleString(getLocale(), { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
/** 58 sec, 3 min: how long a meeting was, not a place in it. */
export const lengthOf = (seconds: number) => new Intl.NumberFormat(getLocale(), { style: "unit", unit: seconds < 60 ? "second" : "minute", unitDisplay: "short" }).format(Math.max(1, seconds < 60 ? Math.floor(seconds) : Math.round(seconds / 60)));

/** One turn: its time plays, its text can be changed, its name can be given. */
const TurnRow = memo(function TurnRow({ turn, name, tint, onPlay, onName, onText }: {
  turn: Turn; name: string | undefined; tint: string | undefined; onPlay: (seconds: number) => void; onName: (person: string) => void; onText: (id: string, before: Word[], text: string, isDone: boolean) => void;
}) {
  /** The words before anybody typed: a correction is always timed against them. */
  const before = useRef(turn.words), typing = useRef(false);
  if (!typing.current) before.current = turn.words;
  const start = before.current[0]?.start ?? 0;
  return <div className={name === undefined ? "meet-turn" : "meet-turn is-named"} data-turn={turn.id} style={tint ? { "--tint": tint } as React.CSSProperties : undefined}>
    {name !== undefined && <button type="button" className="meet-name" aria-label={m.ton_rename({ name })} onClick={() => onName(turn.person!)}>{name}</button>}
    <button type="button" className="meet-time" aria-label={m.ton_play_from({ time: clockTime(start) })} onClick={() => onPlay(start)}>{clockTime(start)}</button>
    <Editable text={said(turn.words)} label={m.meet_text_at({ time: clockTime(start) })} onChange={(text, isDone) => { typing.current = !isDone; onText(turn.id, before.current, text, isDone); }} />
  </div>;
});

/** Marks the word being heard without touching the text, so a caret in it stays where it is. */
function mark(root: HTMLElement | null, turn: Turn | undefined, word: number) {
  if (!("highlights" in CSS)) return;
  CSS.highlights.delete("meet-now");
  const text = turn && root?.querySelector(`[data-turn="${turn.id}"] [contenteditable]`)?.firstChild;
  if (!text || text.textContent !== said(turn.words)) return;
  const from = turn.words.slice(0, word).reduce((sum, item) => sum + item.text.length + 1, 0), range = new Range();
  range.setStart(text, from);
  range.setEnd(text, from + turn.words[word]!.text.length);
  CSS.highlights.set("meet-now", new Highlight(range));
}

/** Marks what was searched for, without touching the text. */
function markFound(root: HTMLElement, words: string[]) {
  if (!("highlights" in CSS)) return;
  const ranges = !words.length ? [] : [...root.querySelectorAll("[contenteditable]")].flatMap((element) => {
    const text = element.firstChild;
    return text instanceof Text ? placesOf(words, text.data).map(({ from, to }) => { const range = new Range(); range.setStart(text, from); range.setEnd(text, to); return range; }) : [];
  });
  if (ranges.length) CSS.highlights.set("meet-found", new Highlight(...ranges)); else CSS.highlights.delete("meet-found");
}

/** One meeting: its title, who spoke, what was said, and the sound of it. */
export function MeetingView({ document: meeting, kept, words, target, onMore }: { document: TranscriptDocument; kept: Kept; words: string[]; target: { block: string } | undefined; onMore: () => void }) {
  const { id } = meeting;
  const [sound, setSound] = useState<Sound | null>();
  const [playing, setPlaying] = useState(false);
  const [clock, setClock] = useState(0);
  const [copied, setCopied] = useState(false);
  /** How far the search for voices is, in percent; undefined while there is none. */
  const [searching, setSearching] = useState<number>();
  const [note, setNote] = useState<string>();
  const [naming, setNaming] = useState<string>();
  /** Out of sight while it plays, the player leaves a button on top. */
  const [isAway, setAway] = useState(false);
  const [isAsking, setAsking] = useState(false);
  const player = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sound) return;
    const watch = new IntersectionObserver(([entry]) => setAway(!entry!.isIntersecting), { rootMargin: "-72px 0px 0px" });
    watch.observe(player.current!);
    return () => watch.disconnect();
  }, [sound]);
  const root = useRef<HTMLDivElement>(null), audio = useRef<HTMLAudioElement>(null), place = useRef<(seconds: number) => void>(undefined);
  const search = useRef<AbortController>(undefined);
  const now = useRef(meeting);
  useEffect(() => { now.current = meeting; });
  const change = useCallback((next: TranscriptDocument) => { now.current = next; void meetings().save(next); }, []);

  useEffect(() => {
    let gone = false;
    void meetings().sound(id).then((found) => { if (!gone) setSound(found ?? null); });
    return () => { gone = true; };
  }, [id, meeting.seconds]);
  const url = useMemo(() => sound ? URL.createObjectURL(new Blob([encodeWav(toSamples(sound), soundRate)], { type: "audio/wav" })) : undefined, [sound]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => {
    const element = root.current!;
    markFound(element, words);
    if (!words.length) return;
    // A corrected text is a new one to the browser.
    const watch = new MutationObserver((changes) => { if (changes.some(({ target: { parentElement, nodeName }, target }) => (nodeName === "#text" ? parentElement : target as Element)?.closest("[contenteditable]"))) markFound(element, words); });
    watch.observe(element, { childList: true, characterData: true, subtree: true });
    return () => { watch.disconnect(); if ("highlights" in CSS) CSS.highlights.delete("meet-found"); };
  }, [words]);
  useEffect(() => {
    if (!target) return;
    // After the page has come to its own place, on a phone from the list to the meeting.
    const frame = requestAnimationFrame(() => root.current?.querySelector(`[data-turn="${CSS.escape(target.block)}"]`)?.scrollIntoView({ block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [target]);
  useEffect(() => () => { search.current?.abort(); if ("highlights" in CSS) CSS.highlights.delete("meet-now"); }, []);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 1800); return () => clearTimeout(timer); }, [copied]);

  /** The page follows the voice until the reader scrolls away. */
  const follow = useRef(false), heard = useRef<string>(undefined);
  const show = useCallback((time: number) => {
    place.current?.(time);
    setClock(Math.floor(time));
    let turn: Turn | undefined, word = 0;
    for (const block of now.current.blocks) {
      if (block.type !== "turn" || !block.words.length) continue;
      if (block.words[0]!.start > time + 0.02) break;
      turn = block;
    }
    while (turn && word + 1 < turn.words.length && turn.words[word + 1]!.start <= time + 0.02) word++;
    mark(root.current, turn, word);
    if (turn && turn.id !== heard.current && follow.current && !root.current?.contains(document.activeElement?.closest("[contenteditable]") ?? null)) {
      root.current?.querySelector(`[data-turn="${turn.id}"]`)?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
    heard.current = turn?.id;
  }, []);
  useEffect(() => {
    if (!playing) return;
    follow.current = true;
    let frame = requestAnimationFrame(function step() { if (audio.current && !dragging.current) show(audio.current.currentTime); frame = requestAnimationFrame(step); });
    const leave = () => { follow.current = false; };
    addEventListener("wheel", leave, { passive: true });
    addEventListener("touchmove", leave, { passive: true });
    return () => { cancelAnimationFrame(frame); removeEventListener("wheel", leave); removeEventListener("touchmove", leave); };
  }, [playing, show]);
  const dragging = useRef(false);
  const seek = useCallback((time: number) => { dragging.current = false; if (audio.current) audio.current.currentTime = time; show(time); }, [show]);
  const drag = useCallback((time: number) => { dragging.current = true; show(time); }, [show]);
  const play = useCallback((time?: number) => { if (time !== undefined) seek(time); void audio.current?.play().catch(() => {}); }, [seek]);

  const onText = useCallback((turn: string, before: Word[], text: string, isDone: boolean) => {
    const current = now.current;
    const blocks = current.blocks.flatMap((block) => block.id !== turn || block.type !== "turn" ? [block] : text || !isDone ? [{ ...block, words: retime(before, text) }] : []);
    change({ ...current, blocks });
  }, [change]);

  const tell = async () => {
    const control = new AbortController();
    search.current = control;
    setNote(undefined);
    setSearching(0);
    try {
      const voices = await hearVoices(toSamples(sound!), findVoicesOnServer, control.signal, (share) => setSearching(Math.min(99, Math.floor(share * 100))));
      if (control.signal.aborted) return;
      // The words as they are now: the text could be corrected while the voices were heard.
      const who = wordPeople(wordsOf(now.current), voices, groupVoices(voices)), count = Math.max(0, ...who) + 1;
      if (count > 1) change(assignPeople(now.current, who.map(String), Object.fromEntries(Array.from({ length: count }, (_, index) => [String(index), m.ton_person({ number: String(index + 1) })]))));
      setNote(count > 1 ? m.ton_people_check() : m.ton_people_one());
    } catch {
      if (!control.signal.aborted) setNote(m.ton_people_error());
    } finally {
      if (search.current === control) setSearching(undefined);
    }
  };

  const turns = meeting.blocks.filter((block) => block.type === "turn"), people = Object.entries(meeting.people);
  const isTold = people.length > 0 && turns.every((turn) => turn.person !== undefined);
  const file = (content: () => BlobPart, type: string, extension: string) => () => save(new Blob([content()], { type }), `${meeting.title.replace(/[\\/:*?"<>|]/g, "-") || "clemii"}.${extension}`);
  const plain = "text/plain;charset=utf-8";
  const copy = () => { void navigator.clipboard?.writeText(toPlainText(meeting)).then(() => setCopied(true), () => {}); };
  /** Whose voice a place in the recording is, for the colours of its line. */
  const spoken = turns.filter((turn) => turn.words.length);
  const tintAt = (time: number) => { const next = spoken.findIndex((item) => item.words[0]!.start > time), turn = spoken[next < 0 ? spoken.length - 1 : Math.max(0, next - 1)]; return turn?.person === undefined ? undefined : colour(meeting, turn.person); };
  // The last seconds are not worth starting the microphone for.
  const isFull = meeting.seconds > freeSeconds - 5;
  let last: string | undefined;
  return <article className="meet-page" ref={root} aria-label={meeting.title}>
    <div className="meet-tools">
      <div className="meet-glass"><ShareMenu items={[
        { label: m.live_save_txt(), run: file(() => toPlainText(meeting), plain, "txt") },
        { label: people.length ? m.ton_save_people() : m.ton_save_times(), run: file(() => toTimedText(meeting), plain, "txt") },
        { label: m.meet_save_md(), run: file(() => toMarkdown(meeting), "text/markdown;charset=utf-8", "md") },
        { label: m.live_save_srt(), run: file(() => toSubtitles(meeting), "application/x-subrip;charset=utf-8", "srt") },
        ...sound ? [{ label: m.live_save_wav(), run: file(() => encodeWav(toSamples(sound), soundRate), "audio/wav", "wav") }] : [],
      ]} />
        {!isFull && <button type="button" aria-label={m.ton_more()} title={m.ton_more()} onClick={() => { audio.current?.pause(); onMore(); }}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><circle className="is-now" cx="12" cy="12" r="4.5" /></svg></button>}
        {playing && isAway && <button type="button" aria-label={m.ton_pause()} onClick={() => audio.current?.pause()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6v12M15 6v12" /></svg></button>}
      </div>
      <span className="ton-gap" />
      <div className="meet-glass"><button type="button" className="has-words" onClick={copy}>{copied ? m.att_copied() : m.att_copy()}</button></div>
    </div>
    <div className="meet-paper">
      {kept !== "all" && <p className="meet-alert" role="alert">{kept === "text" ? m.meet_sound_not_kept() : m.meet_not_kept()}</p>}
      <h1><Editable text={meeting.title} label={m.meet_title_label()} onChange={(title) => { if (title) change({ ...now.current, title }); }} /></h1>
      <p className="meet-when">{dateLine(meeting.created)} · {isFull ? m.meet_first_minutes() : lengthOf(meeting.seconds)}</p>
      <div className="meet-people">
        {people.map(([person, name]) => <button key={person} type="button" style={{ "--tint": colour(meeting, person) } as React.CSSProperties} aria-label={m.ton_rename({ name })} onClick={() => setNaming(person)}><i />{name}</button>)}
        {!isTold && sound && <button type="button" className="is-ask" disabled={searching !== undefined} onClick={() => void tell()}>{searching === undefined ? m.ton_people() : `${m.ton_people_searching()} ${searching} %`}</button>}
        <button type="button" className="is-ask" aria-haspopup="dialog" onClick={(event) => { event.currentTarget.focus(); setAsking(true); }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4c.7 4.6 2.4 6.3 7 7-4.600.7-6.300 2.400-7 7-.7-4.600-2.400-6.300-7-7 4.600-.7 6.300-2.400 7-7zM18.500 15.500c.3 1.900 1 2.600 2.900 2.900-1.900.3-2.600 1-2.900 2.900-.3-1.900-1-2.600-2.900-2.900 1.900-.3 2.600-1 2.900-2.900z" /></svg>{m.meet_ai()}</button>
      </div>
      <p className="meet-note" role="status">{note}</p>
      {sound && <div className="meet-player" ref={player}>
        <audio ref={audio} src={url} preload="auto" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); seek(0); }} />
        <button type="button" className="ton-play" aria-label={playing ? m.ton_pause() : m.ton_play()} onClick={() => playing ? audio.current?.pause() : play()}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d={playing ? "M4 3h4v14H4zM12 3h4v14h-4z" : "M5 2.5v15l13-7.5z"} /></svg>
        </button>
        <Tape samples={sound} place={place} onSeek={seek} onDrag={drag} tintAt={tintAt} />
        <span className="ton-clock">{clockTime(clock || (playing ? 0 : meeting.seconds))}</span>
      </div>}
      <section aria-label={m.att_transcript_label()}>
        {meeting.blocks.map((block) => {
          if (block.type !== "turn") return <p key={block.id} className={`meet-extra is-${block.type}`}>{block.text}</p>;
          const isNew = block.person !== last;
          last = block.person;
          return <TurnRow key={block.id} turn={block} name={isNew && block.person !== undefined ? meeting.people[block.person] : undefined}
            tint={block.person === undefined ? undefined : colour(meeting, block.person)} onPlay={play} onName={setNaming} onText={onText} />;
        })}
      </section>
      {isFull && <aside className="meet-full"><h2>{m.meet_full_title()}</h2><p>{m.meet_full()}</p><GetClemii /></aside>}
    </div>
    {isAsking && <SummaryDialog onClose={() => setAsking(false)} />}
    {naming !== undefined && meeting.people[naming] !== undefined && <NameDialog key={naming} name={meeting.people[naming]} others={people.filter(([person]) => person !== naming).map(([, name]) => name)}
      onClose={() => setNaming(undefined)} onName={(name) => { change(rename(now.current, naming, name)); setNaming(undefined); }} />}
  </article>;
}
