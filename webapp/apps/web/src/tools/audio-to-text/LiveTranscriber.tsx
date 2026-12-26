// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { memo, useCallback, useEffect, useId, useRef, useState } from "react";
import { communityLinks } from "../../../shared/site";
import { durationBucket, transcriptionModel } from "../../../shared/transcription";
import { VoiceLine } from "../../mic-test/instrument";
import { capability, failureOf, MicEngine, type MicFailure } from "../../mic-test/mic-engine";
import { m } from "../../paraglide/messages";
import { decodeFile, downmix, modelSampleRate } from "./audio";
import { clockTime, type Word } from "./formats";
import { LiveSession, type LiveText } from "./live-session";
import { Reader, type Transcript } from "./Reader";
import { Resampler } from "./resampler";
import { recognizeFileOnServer, recognizeOnServer } from "./speech-client";
import { drawLiveTape, Meeting } from "./Tape";

/** The longest recording. At the limit it ends by itself, and nothing is lost. */
const maxRecordingSeconds = 30 * 60;
/** The longest file: the server writes for everybody. */
const maxFileMinutes = 60;
const maxFileBytes = 2 * 1024 ** 3;

type Phase = "idle" | "asking" | "listening" | "finishing" | "reading" | "writing";
const nothing: LiveText = { settled: [], open: [] };

function micFailureText(failure: MicFailure) {
  switch (failure) {
    case "denied": return `${m.mic_denied_title()}. ${m.mic_denied_body()}`;
    case "no-device": return `${m.mic_nodevice_title()}. ${m.mic_nodevice_body()}`;
    case "busy": case "ended": return `${m.mic_busy_title()}. ${m.mic_busy_body()}`;
    default: return m.live_error_record();
  }
}

const pad = (value: number) => String(value).padStart(2, "0");
/** clemii-2026-12-26-15-30-05, in the visitor's local time. */
const recordingName = (date = new Date()) => `clemii-${[date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join("-")}`;

function join(parts: Float32Array[]) {
  const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/** Counts that a transcription started or was completed: page, length bucket and model, nothing else. */
function report(step: "started" | "completed", seconds: number) {
  const query = new URLSearchParams({ page: location.pathname, step, duration: durationBucket(seconds) });
  void fetch(`/events/transcription?${query}`, { method: "POST", keepalive: true }).catch(() => {});
}

export function HowItWorks() {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return <>
    <button type="button" className="ton-link" onClick={() => dialog.current?.showModal()}>{m.att_how_open()}</button>
    <dialog ref={dialog} className="ton-how" aria-labelledby={titleId} onClick={(event) => { if (event.target === dialog.current) dialog.current.close(); }}>
      <div>
        <h2 id={titleId}>{m.att_how_title()}</h2>
        <button className="ton-how-close" type="button" aria-label={m.att_dialog_close()} onClick={() => dialog.current?.close()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
        <ol>
          <li><svg viewBox="0 0 96 64" aria-hidden="true"><path className="is-voice" d="M12 27v10M21 20v24M30 10v44M39 22v20M48 14v36M57 24v16M66 8v48M75 20v24M84 27v10" /></svg><h3>{m.live_how_send_title()}</h3><p>{m.live_how_send()}</p></li>
          <li><svg viewBox="0 0 96 64" aria-hidden="true"><path d="M8 20h28M8 32h32M8 44h20" /><path className="is-voice" d="M62 24v16M71 14v36M80 22v20M89 27v10" /><path className="is-now" d="M50 10v46" /><circle cx="50" cy="8" r="6" /></svg><h3>{m.live_how_write_title()}</h3><p>{m.live_how_write()}</p></li>
          <li><svg viewBox="0 0 96 64" aria-hidden="true"><path className="is-gone" d="M12 32h72" /></svg><h3>{m.live_how_keep_title()}</h3><p>{m.live_how_keep()}</p></li>
        </ol>
        <p className="ton-how-models">{m.live_how_models()} <a href="/third-party/parakeet-tdt-0.6b-v3-NOTICE.txt">{m.live_how_notice()}</a> <a href="/third-party/voices-NOTICE.txt">{m.live_how_voices_notice()}</a> <a href={communityLinks.github} target="_blank" rel="noopener noreferrer">{m.att_how_code_link()}</a></p>
      </div>
    </dialog>
  </>;
}

const Line = memo(function Line({ fixed, open, last }: { fixed: string; open: string; last: boolean }) {
  return <p className={last ? "is-now" : undefined}>{fixed}{open && <span className="ton-soft">{fixed && " "}{open}</span>}</p>;
});

/** Sentence by sentence: the one being said is large, those before it step back. */
function lines({ settled, open }: LiveText) {
  const out: Array<{ start: number; fixed: string; open: string; count: number }> = [];
  let ended = true;
  const add = (word: Word, kind: "fixed" | "open") => {
    if (ended) out.push({ start: word.start, fixed: "", open: "", count: 0 });
    const line = out.at(-1)!;
    line[kind] += `${line[kind] && " "}${word.text}`;
    line.count++;
    ended = line.count > 2 && /[.!?…]$/.test(word.text);
  };
  settled.forEach((word) => add(word, "fixed"));
  open.forEach((word) => add(word, "open"));
  return out;
}

type Voice = { line: VoiceLine; canvas: HTMLCanvasElement | null };

/** The dark room: only the words, the voice and one button. A modal dialog, so nothing behind it can be reached. */
function Room({ phase, text, seconds, percent, waiting, voice, onStop }: {
  phase: Phase; text: LiveText; seconds: number; percent: number; waiting: boolean; voice: React.RefObject<Voice>; onStop: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), scroller = useRef<HTMLDivElement>(null), stop = useRef<HTMLButtonElement>(null);
  /** The text follows the voice until the reader scrolls up. */
  const follow = useRef(true);
  const file = phase === "reading" || phase === "writing";
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    stop.current?.focus({ preventScroll: true });
    return () => element.close();
  }, []);
  useEffect(() => { if (follow.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight; }, [text]);
  const said = lines(text);
  const status = waiting ? m.live_status_waiting()
    : phase === "asking" ? m.live_status_asking()
    : phase === "finishing" ? m.live_status_finishing()
    : phase === "reading" ? m.live_status_reading()
    : phase === "writing" ? m.ton_writing() : m.live_status_listening();
  // Escape would throw a recording away by accident; Stop is the way out.
  return <dialog ref={dialog} className="ton-room" data-phase={phase} aria-label={m.live_label()} onCancel={(event) => event.preventDefault()}>
    <header>
      {!file && <i className="ton-dot" />}
      <span className="ton-room-time" role={file ? undefined : "timer"}>{file ? `${percent} %` : clockTime(seconds)}</span>
      <span className="ton-status" role="status">{status}</span>
    </header>
    <div className="ton-said" ref={scroller} tabIndex={0} role="region" aria-label={m.att_transcript_label()}
      onScroll={(event) => { const box = event.currentTarget; follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80; }}>
      {said.length ? said.map((line, index) => <Line key={line.start} fixed={line.fixed} open={line.open} last={index === said.length - 1} />)
        : <p className="is-now ton-hint">{phase === "asking" ? m.live_status_asking() : file ? m.live_status_reading() : m.ton_speak()}</p>}
    </div>
    {/* Read aloud once settled, never the words that may still change. */}
    <p className="att-live" aria-live="polite">{text.settled.slice(-40).map((word) => word.text).join(" ")}</p>
    <footer>
      {file ? <div className="ton-reel"><i style={{ width: `${percent}%` }}><b className="ton-needle" /></i></div>
        : <canvas ref={(canvas) => { voice.current.canvas = canvas; }} aria-hidden="true" />}
      <button ref={stop} type="button" className="ton-button is-main" disabled={phase === "finishing"} onClick={onStop}>{phase === "asking" ? m.att_cancel() : m.ton_stop()}</button>
      <p>{m.live_notice()}</p>
    </footer>
  </dialog>;
}

/** The page's instrument: two ways in, a dark room while it listens, then the text with its sound. */
export function LiveTranscriber() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [transcript, setTranscript] = useState<Transcript>();
  const [text, setText] = useState<LiveText>(nothing);
  const [seconds, setSeconds] = useState(0);
  const [percent, setPercent] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string>();
  /** Sound that could not be written down; it is kept so it can be tried again. */
  const [failed, setFailed] = useState<{ samples: Float32Array; name: string; base: Transcript | undefined }>();
  const run = useRef<{ stop: () => void; cancel: () => void }>(undefined);
  const voice = useRef<Voice>({ line: new VoiceLine(), canvas: null });
  const noticeId = useId();
  const root = useRef<HTMLDivElement>(null);
  const busy = phase !== "idle";

  useEffect(() => () => run.current?.cancel(), []);
  // Leaving by accident would lose what is being said: the browser asks first.
  useEffect(() => {
    if (phase !== "listening") return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [phase]);
  // The finished text takes the place of the two ways in: bring its top into view.
  useEffect(() => { if (transcript && phase === "idle") root.current?.scrollIntoView({ block: "start" }); }, [transcript, phase]);

  const begin = useCallback((next: Phase) => {
    setPhase(next);
    setText(nothing);
    setError(undefined);
    setFailed(undefined);
    setWaiting(false);
    setSeconds(0);
    setPercent(0);
  }, []);
  const end = useCallback((message?: string) => {
    run.current = undefined;
    setWaiting(false);
    if (message) setError(message);
    setPhase("idle");
  }, []);
  /** Puts new words and their sound after what is on the page already. */
  const keep = useCallback((base: Transcript | undefined, words: Word[], samples: Float32Array, name: string) => {
    const shift = (base?.samples.length ?? 0) / modelSampleRate;
    setTranscript({
      words: [...base?.words ?? [], ...words.map((word) => ({ ...word, start: word.start + shift, end: word.end + shift }))],
      samples: base ? join([base.samples, samples]) : samples, name: base?.name ?? name,
    });
  }, []);
  const settle = useCallback(async (session: LiveSession, samples: () => Float32Array, name: string, base: Transcript | undefined) => {
    let words: Word[];
    try {
      words = await session.done;
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      setFailed({ samples: samples(), name, base });
      return end(m.live_error_service());
    }
    if (!words.length) return end(m.live_status_empty());
    const sound = samples();
    keep(base, words, sound, name);
    report("completed", sound.length / modelSampleRate);
    end();
  }, [end, keep]);

  const write = useCallback(async (samples: Float32Array, name: string, base: Transcript | undefined) => {
    const length = samples.length / modelSampleRate;
    let latest = nothing;
    setPhase("writing");
    report("started", length);
    const session = new LiveSession(recognizeFileOnServer, {
      onText: (now) => { latest = now; setText(now); }, onWaiting: setWaiting,
      onProgress: (done) => setPercent(Math.min(99, Math.floor(done / length * 100))),
    });
    // Stopping a file keeps the words that are there already.
    run.current = { stop: () => { session.cancel(); if (latest.settled.length) keep(base, latest.settled, samples, name); end(); }, cancel: () => session.cancel() };
    session.add(samples);
    session.end();
    await settle(session, () => samples, name, base);
  }, [end, keep, settle]);

  const choose = useCallback(async (file: File) => {
    begin("reading");
    let stopped = false;
    run.current = { stop: () => { stopped = true; end(); }, cancel: () => { stopped = true; } };
    if (file.size > maxFileBytes) return end(m.att_error_too_large());
    let samples: Float32Array;
    try {
      samples = downmix((await decodeFile(file)).channels);
    } catch {
      if (!stopped) end(m.att_error_decode());
      return;
    }
    if (stopped) return;
    if (samples.length > maxFileMinutes * 60 * modelSampleRate) return end(m.live_error_long({ minutes: String(maxFileMinutes) }));
    await write(samples, file.name.replace(/\.[^.]+$/, "").slice(0, 80) || "clemii", undefined);
  }, [begin, end, write]);

  const listen = useCallback(async (base: Transcript | undefined) => {
    const problem = capability();
    if (problem) { setError(micFailureText(problem)); return; }
    // In the click: Safari starts audio only from one.
    const engine = new MicEngine();
    begin("asking");
    const session = new LiveSession(recognizeOnServer, { onText: setText, onWaiting: setWaiting });
    const sound: Float32Array[] = [];
    let gone = false, frame = 0, whole = 0, ended = false;
    const cancel = () => { gone = true; cancelAnimationFrame(frame); session.cancel(); engine.close(); };
    const finish = () => { setPhase((now) => now === "listening" ? "finishing" : now); engine.stopRecording(); };
    const fail = (failure: MicFailure) => { if (gone) return; cancel(); end(micFailureText(failure)); };
    run.current = { stop: () => { cancel(); end(); }, cancel };
    // An unplugged microphone ends the recording; what was said until then is kept.
    engine.onEnded = () => { ended = true; finish(); };
    try {
      await engine.open();
    } catch (reason) {
      return fail(failureOf(reason));
    }
    if (gone) return;
    if (ended) return fail("ended");
    const line = voice.current.line = new VoiceLine(), glide = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    let last = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const step = Math.min(0.05, last ? (now - last) / 1000 : 0);
      last = now;
      // Also keeps the engine on the channel that hears.
      line.advance(step, engine.measure().peak);
      drawLiveTape(voice.current.canvas, line, glide);
    };
    frame = requestAnimationFrame(tick);
    const resampler = new Resampler(engine.context.sampleRate);
    const hear = (samples: Float32Array) => { sound.push(samples); session.add(samples); };
    // Recording starts at once. Safari on a Mac is quiet for the first seconds (capture-settling.ts);
    // the session raises those before it sends them, so nobody has to wait for them.
    const started = await engine.record((now) => {
      if (Math.floor(now) !== whole) { whole = Math.floor(now); setSeconds(whole); }
    }, () => {
      if (gone) return;
      cancelAnimationFrame(frame);
      hear(resampler.flush());
      session.end();
      engine.close();
      setPhase("finishing");
    }, maxRecordingSeconds, (block) => hear(resampler.push(block)));
    if (gone) return;
    if (!started) return fail("unsupported");
    setPhase("listening");
    report("started", 0);
    run.current = { stop: finish, cancel };
    await settle(session, () => join(sound), recordingName(), base);
  }, [begin, end, settle]);

  const alert = error && <div className="ton-alert" role="alert"><p>{error}</p>
    {failed && <button type="button" className="ton-button" onClick={() => { const { samples, name, base } = failed; begin("writing"); void write(samples, name, base); }}>{m.live_retry()}</button>}</div>;

  return <div className="ton" ref={root}>
    {transcript ? <>
      {alert}
      <Reader transcript={transcript} onMore={() => void listen(transcript)} onNew={() => { setTranscript(undefined); setError(undefined); setFailed(undefined); }} />
    </> : <div className="ton-start">
      <Meeting />
      {alert}
      <div className="ton-ways">
        <label className="ton-way" onDragOver={(event) => { event.preventDefault(); event.currentTarget.classList.add("is-over"); }} onDragLeave={(event) => event.currentTarget.classList.remove("is-over")}
          onDrop={(event) => { event.preventDefault(); event.currentTarget.classList.remove("is-over"); const file = event.dataTransfer.files[0]; if (file) void choose(file); }}>
          <input type="file" aria-label={m.ton_file()} aria-describedby={noticeId}
            accept="audio/*,video/*,.m4a,.mp3,.wav,.mp4,.mov,.webm,.ogg,.oga,.opus,.flac,.aac,.caf,.qta"
            onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void choose(file); }} />
          <i><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M20 28V8M11 17l9-9 9 9M6 26v8h28v-8" /></svg></i>
          <strong>{m.ton_file()}</strong><span>{m.ton_file_hint()}</span>
        </label>
        <button type="button" className="ton-way is-record" aria-label={m.live_record()} aria-describedby={noticeId} onClick={() => void listen(undefined)}>
          <i /><strong>{m.ton_record()}</strong><span>{m.ton_record_hint()}</span>
        </button>
      </div>
      <div className="ton-notice"><span id={noticeId}>{m.live_notice()}</span> <HowItWorks /></div>
    </div>}
    {busy && <Room phase={phase} text={text} seconds={seconds} percent={percent} waiting={waiting} voice={voice} onStop={() => run.current?.stop()} />}
  </div>;
}
