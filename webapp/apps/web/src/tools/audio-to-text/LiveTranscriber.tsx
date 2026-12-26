// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { communityLinks } from "../../../shared/site";
import { durationBucket, transcriptionModel } from "../../../shared/transcription";
import { drawVoiceLine, VoiceLine } from "../../mic-test/instrument";
import { capability, encodeWav, failureOf, MicEngine, type MicFailure } from "../../mic-test/mic-engine";
import { m } from "../../paraglide/messages";
import { decodeFile, downmix, modelSampleRate } from "./audio";
import { clockTime, cueWords, toSrt, type Word } from "./formats";
import { LiveSession, type LiveText } from "./live-session";
import { Resampler } from "./resampler";
import { recognizeOnServer } from "./speech-client";

/** The longest recording. At the limit it ends by itself, and nothing is lost. */
const maxRecordingSeconds = 30 * 60;
/** The longest file: the server writes for everybody. */
const maxFileMinutes = 60;
const maxFileBytes = 2 * 1024 ** 3;
/** A pause this long begins a new paragraph. */
const paragraphSeconds = 1.6;

type Phase = "idle" | "asking" | "listening" | "finishing" | "reading" | "writing";
type Take = { blob: Blob; name: string };

function micFailureText(failure: MicFailure) {
  switch (failure) {
    case "denied": return `${m.mic_denied_title()}. ${m.mic_denied_body()}`;
    case "no-device": return `${m.mic_nodevice_title()}. ${m.mic_nodevice_body()}`;
    case "busy": case "ended": return `${m.mic_busy_title()}. ${m.mic_busy_body()}`;
    default: return m.live_error_record();
  }
}

const pad = (value: number) => String(value).padStart(2, "0");
/** 2026-12-26-15-30-05, in the visitor's local time. */
const stamp = (date = new Date()) => [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join("-");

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

/** Counts that a transcription started or was completed: page, length bucket and model, nothing else. */
function report(step: "started" | "completed", seconds: number) {
  const query = new URLSearchParams({ page: location.pathname, step, duration: durationBucket(seconds) });
  void fetch(`/events/transcription?${query}`, { method: "POST", keepalive: true }).catch(() => {});
}

/** Words as paragraphs, split where the speaker paused; `open` counts how many words at the end may still change. */
function paragraphs(settled: Word[], open: Word[]) {
  const all = [...settled, ...open], out: Array<{ start: number; fixed: string; pending: string }> = [];
  all.forEach((word, index) => {
    const before = all[index - 1];
    if (!before || (word.start - before.end > paragraphSeconds && /[.!?…]$/.test(before.text))) out.push({ start: word.start, fixed: "", pending: "" });
    const last = out.at(-1)!;
    if (index < settled.length) last.fixed += `${last.fixed && " "}${word.text}`;
    else last.pending += `${last.pending && " "}${word.text}`;
  });
  return out;
}

const icons = {
  mic: <svg viewBox="0 0 32 32" aria-hidden="true"><rect x="12" y="5" width="8" height="14" rx="4" fill="currentColor" stroke="none" /><path d="M7.5 15.5a8.5 8.5 0 0 0 17 0M16 24v3.5" /></svg>,
  file: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 3.5H7A1.5 1.5 0 0 0 5.5 5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8.5zM13.5 3.5v5h5M9 14.5v1M12 12.5v5M15 13.5v3" /></svg>,
  copy: <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="12" rx="2" /><path d="M15.5 8.5v-3a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></svg>,
  done: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5.5 12.5 4.5 4.5 9-10" /></svg>,
  save: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7.5 11 12 15.5 16.5 11M5 19.5h14" /></svg>,
};

function HowItWorks() {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return <>
    <button type="button" className="live-how" onClick={() => dialog.current?.showModal()}>{m.att_how_open()}</button>
    <dialog ref={dialog} className="att-dialog" aria-labelledby={titleId} onClick={(event) => { if (event.target === dialog.current) dialog.current.close(); }}>
      <button className="att-dialog-close" type="button" aria-label={m.att_dialog_close()} onClick={() => dialog.current?.close()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
      <h2 id={titleId}>{m.att_how_title()}</h2>
      <p>{m.live_how_body()}</p>
      <h3>{m.live_how_kept_title()}</h3>
      <p>{m.live_how_kept()}</p>
      <h3>{m.att_how_model_title()}</h3>
      <p>{m.att_how_model()} <a href={`https://huggingface.co/${transcriptionModel.repository}`} target="_blank" rel="noopener noreferrer">{m.att_how_model_links()}</a>. <a href="/third-party/parakeet-tdt-0.6b-v3-NOTICE.txt">{m.live_how_notice()}</a>.</p>
      <p>{m.att_how_code()} <a href={communityLinks.github} target="_blank" rel="noopener noreferrer">{m.att_how_code_link()}</a></p>
    </dialog>
  </>;
}

/** Saving as a menu that opens over the page and closes with Escape, a choice or a click elsewhere. */
function SaveMenu({ disabled, items }: { disabled: boolean; items: Array<{ label: string; run: () => void }> }) {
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
  return <div className="live-save" ref={root} onKeyDown={onKey}>
    <button ref={trigger} type="button" className="live-key" disabled={disabled} aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} onClick={() => setOpen(!open)}>{icons.save}<span>{m.live_save()}</span></button>
    {open && <div className="live-menu" role="menu" id={menuId} aria-label={m.live_save()}>
      {items.map((item) => <button key={item.label} type="button" role="menuitem" onClick={() => { item.run(); close(); }}>{item.label}</button>)}
    </div>}
  </div>;
}

/** The instrument: speak and read along, or add a file. One button, one page of text. */
export function LiveTranscriber() {
  const [phase, setPhase] = useState<Phase>("idle");
  /** What earlier recordings on this page left; the current one is `text`. */
  const [kept, setKept] = useState<Word[]>([]);
  const [text, setText] = useState<LiveText>({ settled: [], open: [] });
  const [seconds, setSeconds] = useState(0);
  const [percent, setPercent] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string>();
  /** The last sound, kept in this page so it can be saved or tried again. */
  const [take, setTake] = useState<Take>();
  const [canRetry, setCanRetry] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [copied, setCopied] = useState(false);
  const [dragging, setDragging] = useState(false);

  const run = useRef<{ stop: () => void; cancel: () => void }>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const scope = useRef<HTMLCanvasElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const noticeId = useId();
  /** The text follows the voice until the reader scrolls up. */
  const follow = useRef(true);

  useEffect(() => () => run.current?.cancel(), []);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 1800); return () => clearTimeout(timer); }, [copied]);
  useEffect(() => { if (follow.current && paper.current) paper.current.scrollTop = paper.current.scrollHeight; }, [text]);
  const busy = phase !== "idle";
  // Leaving by accident would lose what is being said: the browser asks first.
  useEffect(() => {
    if (phase !== "listening") return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [phase]);

  /** A new run's words follow what is on the page already, in time as well. */
  const begin = useCallback((base: Word[]) => {
    setKept(base);
    setText({ settled: [], open: [] });
    setError(undefined);
    setCanRetry(false);
    setEmpty(false);
    setWaiting(false);
    setSeconds(0);
    setPercent(0);
    follow.current = true;
    const shift = base.length ? Math.ceil(base.at(-1)!.end + 2) : 0;
    const later = (words: Word[]) => shift ? words.map((word) => ({ ...word, start: word.start + shift, end: word.end + shift })) : words;
    return { onText: ({ settled, open }: LiveText) => setText({ settled: later(settled), open: later(open) }), onWaiting: setWaiting };
  }, []);

  /** Waits for a session's last words; on failure the sound stays and can be tried again. */
  const settle = useCallback(async (session: LiveSession, length: () => number) => {
    try {
      const words = await session.done;
      setEmpty(!words.length);
      if (words.length) report("completed", length());
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      setError(m.live_error_service());
      setCanRetry(true);
    }
    run.current = undefined;
    setWaiting(false);
    setPhase("idle");
  }, []);

  const transcribe = useCallback(async (file: Blob, name: string, base: Word[]) => {
    const handlers = begin(base);
    let stopped = false;
    let session: LiveSession | undefined;
    const cancel = () => { stopped = true; session?.cancel(); };
    // Stopping a file keeps the words that are there already.
    run.current = { stop: () => { cancel(); run.current = undefined; setText(({ settled }) => ({ settled, open: [] })); setPhase("idle"); }, cancel };
    setPhase("reading");
    setTake({ blob: file, name });
    const fail = (message: string) => { if (!stopped) { run.current = undefined; setError(message); setPhase("idle"); } };
    if (file.size > maxFileBytes) return fail(m.att_error_too_large());
    let samples: Float32Array;
    try {
      samples = downmix((await decodeFile(file)).channels);
    } catch {
      return fail(m.att_error_decode());
    }
    if (stopped) return;
    const length = samples.length / modelSampleRate;
    if (length > maxFileMinutes * 60) return fail(m.live_error_long({ minutes: String(maxFileMinutes) }));
    setPhase("writing");
    report("started", length);
    session = new LiveSession(recognizeOnServer, { ...handlers, onProgress: (done) => setPercent(Math.min(99, Math.floor(done / length * 100))) });
    session.add(samples);
    session.end();
    await settle(session, () => length);
  }, [begin, settle]);

  const listen = useCallback(async () => {
    const problem = capability();
    if (problem) { setError(micFailureText(problem)); return; }
    // In the click: Safari starts audio only from one.
    const engine = new MicEngine();
    const handlers = begin([...kept, ...text.settled]);
    const session = new LiveSession(recognizeOnServer, handlers);
    let gone = false, frame = 0, recorded = 0;
    const cancel = () => { gone = true; cancelAnimationFrame(frame); session.cancel(); engine.close(); };
    const finish = () => { setPhase((now) => now === "listening" ? "finishing" : now); engine.stopRecording(); };
    const fail = (failure: MicFailure) => { if (gone) return; cancel(); run.current = undefined; setError(micFailureText(failure)); setPhase("idle"); };
    run.current = { stop: () => { cancel(); run.current = undefined; setPhase("idle"); }, cancel };
    setPhase("asking");
    let ended = false;
    // An unplugged microphone ends the recording; what was said until then is kept.
    engine.onEnded = () => { ended = true; finish(); };
    try {
      await engine.open();
    } catch (reason) {
      return fail(failureOf(reason));
    }
    if (gone) return;
    if (ended) return fail("ended");
    const line = new VoiceLine(), glide = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    let last = 0, ink = "";
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const step = Math.min(0.05, last ? (now - last) / 1000 : 0);
      last = now;
      // Also keeps the engine on the channel that hears.
      line.advance(step, engine.measure().peak);
      if (scope.current) drawVoiceLine(scope.current, line, glide, ink ||= getComputedStyle(scope.current).color);
    };
    frame = requestAnimationFrame(tick);
    const resampler = new Resampler(engine.context.sampleRate);
    // Recording starts at once. Safari on a Mac is quiet for the first seconds (capture-settling.ts);
    // the session raises those before it sends them, so nobody has to wait for them.
    const started = await engine.record((now) => {
      if (Math.floor(now) !== recorded) { recorded = Math.floor(now); setSeconds(recorded); }
    }, ({ buffer, seconds: length }) => {
      if (gone) return;
      recorded = length;
      cancelAnimationFrame(frame);
      setTake({ blob: new Blob([encodeWav(buffer.getChannelData(0), buffer.sampleRate)], { type: "audio/wav" }), name: `clemii-${stamp()}.wav` });
      session.add(resampler.flush());
      session.end();
      engine.close();
      setPhase("finishing");
    }, maxRecordingSeconds, (block) => session.add(resampler.push(block)));
    if (gone) return;
    if (!started) return fail("unsupported");
    setPhase("listening");
    report("started", 0);
    run.current = { stop: finish, cancel };
    await settle(session, () => recorded);
  }, [begin, kept, settle, text.settled]);

  const words = [...kept, ...text.settled];
  const shown = paragraphs(words, text.open);
  const plain = () => `${shown.map((part) => [part.fixed, part.pending].filter(Boolean).join(" ")).join("\n\n")}\n`;
  const hasText = shown.length > 0;
  const choose = (files: FileList | null) => {
    const file = files?.[0];
    if (input.current) input.current.value = "";
    if (file && !busy) void transcribe(file, file.name, words);
  };
  const onDrop = (event: DragEvent) => { event.preventDefault(); setDragging(false); choose(event.dataTransfer.files); };
  const clear = () => { setKept([]); setText({ settled: [], open: [] }); setTake(undefined); setError(undefined); setCanRetry(false); setEmpty(false); setSeconds(0); };
  const base = take ? take.name.replace(/\.[^.]+$/, "").slice(0, 80) : `clemii-${stamp()}`;

  const status = waiting ? m.live_status_waiting()
    : phase === "asking" ? m.live_status_asking()
    : phase === "listening" ? m.live_status_listening()
    : phase === "finishing" ? m.live_status_finishing()
    : phase === "reading" ? m.live_status_reading()
    : phase === "writing" ? m.live_status_writing({ percent: String(percent) })
    : empty ? m.live_status_empty()
    : hasText ? m.att_status_done() : m.live_status_ready();

  return <>
    <div className="live" data-phase={phase} data-dragging={dragging || undefined} role="group" aria-label={m.live_label()}
      onDragEnter={(event) => { event.preventDefault(); if (!busy) setDragging(true); }}
      onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = busy ? "none" : "copy"; }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false); }}
      onDrop={onDrop}>
      <input ref={input} className="att-file" type="file" tabIndex={-1} aria-hidden="true"
        accept="audio/*,video/*,.m4a,.mp3,.wav,.mp4,.mov,.webm,.ogg,.oga,.opus,.flac,.aac,.caf,.qta" onChange={(event) => choose(event.target.files)} />

      <div className="live-head">
        <p className="live-status" role="status">{status}</p>
        {phase === "listening" || phase === "finishing" ? <span className="live-time" role="timer">{clockTime(seconds)}</span>
          : hasText && !busy && <button type="button" className="live-clear" onClick={clear}>{m.live_clear()}</button>}
      </div>

      <div className="live-paper" ref={paper} tabIndex={0} role="region" aria-label={m.att_transcript_label()}
        onScroll={(event) => { const box = event.currentTarget; follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40; }}>
        {hasText ? shown.map((part) => <p key={part.start}>{part.fixed}{part.pending && <span className="live-open">{part.fixed && " "}{part.pending}</span>}</p>)
          : <p className="live-hint" aria-hidden="true">{dragging ? m.att_drop_here() : m.live_hint()}</p>}
      </div>
      {/* Read aloud once settled, never the words that may still change. */}
      <p className="att-live" aria-live="polite">{text.settled.slice(-40).map((word) => word.text).join(" ")}</p>
      {error && <div className="live-error" role="alert"><p>{error}</p>
        {canRetry && take && <button type="button" onClick={() => void transcribe(take.blob, take.name, kept)}>{m.live_retry()}</button>}</div>}

      <div className="live-line" aria-hidden="true">
        {phase === "writing" || phase === "reading" ? <i className="live-bar"><i style={{ width: `${percent}%` }} /></i> : <canvas ref={scope} hidden={phase !== "listening"} />}
      </div>

      <div className="live-keys">
        <button type="button" className="live-key" disabled={busy} onClick={() => input.current?.click()}>{icons.file}<span>{m.live_file()}</span></button>
        <button type="button" className="live-record" disabled={phase === "finishing"} aria-describedby={noticeId}
          aria-label={busy ? m.att_stop() : m.live_record()} onClick={() => { if (run.current) run.current.stop(); else void listen(); }}>
          {busy ? <i /> : icons.mic}
        </button>
        <div className="live-right">
          <SaveMenu disabled={!hasText || busy} items={[
            { label: m.live_save_txt(), run: () => save(new Blob([plain()], { type: "text/plain;charset=utf-8" }), `${base}.txt`) },
            { label: m.live_save_srt(), run: () => save(new Blob([toSrt(cueWords(words))], { type: "application/x-subrip;charset=utf-8" }), `${base}.srt`) },
            ...(take?.name.startsWith("clemii-") ? [{ label: m.live_save_wav(), run: () => save(take.blob, take.name) }] : []),
          ]} />
          <button type="button" className="live-key" disabled={!hasText || busy} onClick={() => { void navigator.clipboard?.writeText(plain().trim()).then(() => setCopied(true), () => {}); }}>{copied ? icons.done : icons.copy}<span>{copied ? m.att_copied() : m.live_copy()}</span></button>
        </div>
      </div>
    </div>
    <div className="live-notice"><span id={noticeId}>{m.live_notice()}</span> <HowItWorks /></div>
  </>;
}
