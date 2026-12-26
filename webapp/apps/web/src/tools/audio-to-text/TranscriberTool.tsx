// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from "react";
import { communityLinks } from "../../../shared/site";
import { modelBytes, transcriptionModel } from "../../../shared/transcription";
import { ClemiiAvatar } from "../../landing/ClemiiMascot";
import { MicEngine } from "../../mic-test/mic-engine";
import { m } from "../../paraglide/messages";
import { clockTime, toPlainText, toSrt, type Cue } from "./formats";
import { threadCount, Transcriber, type TranscriberState } from "./transcriber";
import { VoiceRecorder } from "./VoiceRecorder";

const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);
const idleState: TranscriberState = { phase: "idle", cues: [] };

/** The file's name without its extension, for the saved transcript. */
function baseName(name: string | undefined) {
  return (name ?? "transcript").replace(/\.[^.]+$/, "").slice(0, 80) || "transcript";
}

/** Saves a file through a temporary link; a download is a navigation, not a request. */
function save(content: Blob, name: string) {
  const url = URL.createObjectURL(content);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function statusText(state: TranscriberState) {
  switch (state.phase) {
    case "preparing":
      return state.download
        ? m.att_status_downloading({ loaded: String(megabytes(state.download.loaded)), total: String(megabytes(state.download.total)) })
        : m.att_status_preparing();
    case "analyzing": return m.att_status_analyzing();
    case "writing": return m.att_status_writing({ percent: String(percentOf(state)) });
    case "done": return m.att_status_done();
    default: return state.stopped ? m.att_status_stopped() : m.att_status_ready();
  }
}

function percentOf(state: TranscriberState) {
  if (state.phase === "preparing" && state.download) return Math.floor((state.download.loaded / state.download.total) * 100);
  if (state.phase === "writing" && state.chunks) return Math.floor((state.chunks.done / Math.max(1, state.chunks.total)) * 100);
  return 0;
}

/** What screen readers hear: each step once, and progress in quarters, not every percent. */
function announcement(state: TranscriberState) {
  const percent = percentOf(state);
  if (state.phase === "preparing" && state.download) return `${m.att_status_preparing()} ${Math.floor(percent / 25) * 25}%`;
  if (state.phase === "writing") return m.att_status_writing({ percent: String(Math.floor(percent / 25) * 25) });
  if (state.phase === "error") return failureText(state);
  return statusText(state);
}

function failureText(state: TranscriberState) {
  switch (state.failure) {
    case "decode": return m.att_error_decode();
    case "memory": return m.att_error_memory();
    case "too-large": return m.att_error_too_large();
    case "unsupported": return m.att_error_unsupported();
    default: return m.att_error_model();
  }
}

function HowItWorks() {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [threads, setThreads] = useState(0);
  const repository = `https://huggingface.co/${transcriptionModel.repository}`;
  return <>
    <button type="button" className="att-how-button" onClick={() => { setThreads(threadCount()); dialog.current?.showModal(); }}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" /><path d="M8 7.2v4M8 4.8v.1" /></svg>{m.att_how_open()}
    </button>
    <dialog ref={dialog} className="att-dialog" aria-labelledby={titleId} onClick={(event) => { if (event.target === dialog.current) dialog.current.close(); }}>
      <button className="att-dialog-close" type="button" aria-label={m.att_dialog_close()} onClick={() => dialog.current?.close()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
      <h2 id={titleId}>{m.att_how_title()}</h2>
      <p>{m.att_how_device()}</p>
      <h3>{m.att_how_model_title()}</h3>
      <p>{m.att_how_model()} <a href={repository} target="_blank" rel="noopener noreferrer">{m.att_how_model_links()}</a></p>
      <h3>{m.att_how_runtime_title()}</h3>
      <p>{m.att_how_runtime({ threads: String(threads || "") })}</p>
      <h3>{m.att_how_download_title()}</h3>
      <p>{m.att_how_download({ size: String(megabytes(modelBytes)) })}</p>
      <p>{m.att_how_licences()} <a href="/third-party/parakeet-tdt-0.6b-v3-NOTICE.txt">Parakeet TDT 0.6B v3 (CC BY 4.0)</a>, <a href="/third-party/onnxruntime-web-LICENSE.txt">ONNX Runtime Web (MIT)</a>, <a href="/third-party/parakeet.js-LICENSE.txt">parakeet.js (MIT)</a></p>
      <p>{m.att_how_code()} <a href={communityLinks.github} target="_blank" rel="noopener noreferrer">{m.att_how_code_link()}</a></p>
    </dialog>
  </>;
}

function Transcript({ cues }: { cues: Cue[] }) {
  return <ol className="att-transcript">
    {cues.map((cue, index) => <li key={`${cue.start}-${index}`}><time>{clockTime(cue.start)}</time><span>{cue.text}</span></li>)}
  </ol>;
}

/** The tool itself: the drop zone, the steps with their honest progress, and the result. */
export function TranscriberTool() {
  const transcriber = useMemo(() => new Transcriber(), []);
  const state = useSyncExternalStore(
    (listener) => transcriber.subscribe(listener),
    () => transcriber.state,
    () => idleState,
  );
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  /** The microphone while it records. */
  const [recorder, setRecorder] = useState<MicEngine | undefined>();
  const [recorderError, setRecorderError] = useState<string | undefined>();
  /** The recording now being written down; it exists only in this page until the person saves it. */
  const [take, setTake] = useState<File | undefined>();
  const statusId = useId();
  useEffect(() => () => transcriber.cancel(), [transcriber]);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(timer); }, [copied]);

  const choose = (files: FileList | null) => {
    const file = files?.[0];
    if (file) { setTake(undefined); setRecorderError(undefined); void transcriber.choose(file); }
    if (input.current) input.current.value = "";
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    choose(event.dataTransfer.files);
  };
  const record = () => {
    transcriber.reset();
    setTake(undefined);
    setRecorderError(undefined);
    try { setRecorder(new MicEngine()); } catch { setRecorderError(m.att_record_unsupported()); }
  };
  const recorded = (file: File) => { setRecorder(undefined); setTake(file); void transcriber.choose(file); };
  const saveTake = take && <button type="button" className="att-secondary" onClick={() => save(take, take.name)}>{m.att_record_save()}</button>;
  const working = state.phase === "preparing" || state.phase === "analyzing" || state.phase === "writing";
  const percent = percentOf(state);
  const showProgress = (state.phase === "preparing" && Boolean(state.download)) || state.phase === "writing";
  const name = baseName(state.fileName);

  if (recorder) {
    return <div className="att-tool" data-phase="recording">
      <VoiceRecorder engine={recorder} onDone={recorded} onCancel={() => setRecorder(undefined)} onFail={(reason) => { setRecorder(undefined); setRecorderError(reason); }} />
      <HowItWorks />
    </div>;
  }
  return <div className="att-tool" data-phase={state.phase}>
    <input ref={input} className="att-file" type="file" tabIndex={-1} aria-hidden="true"
      accept="audio/*,video/*,.m4a,.mp3,.wav,.mp4,.mov,.webm,.ogg,.oga,.opus,.flac,.aac,.caf,.qta"
      onChange={(event) => choose(event.target.files)} />
    {(state.phase === "idle" || state.phase === "error") && (
      <div className={`att-drop${dragging ? " is-dragging" : ""}`}
        onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
        onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false); }}
        onDrop={onDrop}>
        <svg className="att-drop-icon" viewBox="0 0 48 48" aria-hidden="true"><path d="M8 26v-4M14 32V16M20 36V12M26 30V18M32 34V14M38 28v-8M44 25v-2M2 25v-2" /></svg>
        <p className="att-drop-title">{dragging ? m.att_drop_here() : m.att_drop_title()}</p>
        <p className="att-drop-or" aria-hidden="true">{m.att_drop_or()}</p>
        <div className="att-actions att-sources">
          <button type="button" className="att-primary" onClick={() => input.current?.click()} aria-describedby={`${statusId}-formats`}>{m.att_choose()}</button>
          <button type="button" className="att-secondary" onClick={record}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>{m.att_record()}</button>
        </div>
        <p className="att-formats" id={`${statusId}-formats`}>{m.att_formats()}</p>
        {state.phase === "error" && <p className="att-error" role="alert">{failureText(state)}</p>}
        {recorderError && <p className="att-error" role="alert">{recorderError}</p>}
        {state.phase === "error" && saveTake && <div className="att-actions">{saveTake}</div>}
      </div>
    )}
    {state.phase === "confirm" && (
      <div className="att-confirm" role="group" aria-labelledby={`${statusId}-confirm`}>
        <h2 id={`${statusId}-confirm`}>{m.att_confirm_title()}</h2>
        <p>{m.att_confirm_body({ size: String(megabytes(modelBytes)) })}</p>
        <div className="att-actions">
          <button type="button" className="att-primary" onClick={() => void transcriber.confirm()} autoFocus>{m.att_confirm_start()}</button>
          <button type="button" className="att-secondary" onClick={() => { setTake(undefined); transcriber.reset(); }}>{m.att_cancel()}</button>
          {saveTake}
        </div>
      </div>
    )}
    {state.phase !== "confirm" && (
      <div className="att-status-row">
        <ClemiiAvatar className={`att-helper${working ? " is-working" : ""}`} />
        <div className="att-status">
          <p id={statusId} className="att-status-text">{state.phase === "error" ? m.att_status_ready() : statusText(state)}</p>
          {showProgress && (
            <progress className="att-progress" max={100} value={percent} aria-labelledby={statusId}
              aria-valuetext={m.att_progress_value({ percent: String(percent) })} />
          )}
        </div>
        {working && <button type="button" className="att-secondary att-stop" onClick={() => { setTake(undefined); transcriber.cancel(); }}>{m.att_stop()}</button>}
        {!working && state.phase !== "done" && <span className="att-stays"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8 3 3.7v4c0 3 2.1 5.4 5 6.5 2.9-1.1 5-3.5 5-6.5v-4z" /></svg>{m.att_stays()}</span>}
      </div>
    )}
    <p className="att-live" aria-live="polite" role="status">{announcement(state)}</p>
    {(state.phase === "writing" || state.phase === "done") && (
      <section className="att-result" aria-label={m.att_transcript_label()}>
        {state.cues.length ? <Transcript cues={state.cues} /> : state.phase === "done" && <p className="att-empty">{m.att_empty()}</p>}
        {state.phase === "done" && <>
          {state.cues.length > 0 && <div className="att-actions">
            <button type="button" className="att-primary" onClick={() => { void navigator.clipboard?.writeText(toPlainText(state.cues)).then(() => setCopied(true)); }}>{copied ? m.att_copied() : m.att_copy()}</button>
            <button type="button" className="att-secondary" onClick={() => save(new Blob([toPlainText(state.cues)], { type: "text/plain;charset=utf-8" }), `${name}.txt`)}>{m.att_download_txt()}</button>
            <button type="button" className="att-secondary" onClick={() => save(new Blob([toSrt(state.cues)], { type: "application/x-subrip;charset=utf-8" }), `${name}.srt`)}>{m.att_download_srt()}</button>
            {saveTake}
          </div>}
          {state.requests !== undefined && <div className="att-proof">
            <p className="att-proof-count"><span>{m.att_proof_label()}</span><strong data-testid="network-requests">{state.requests}</strong></p>
            <p>{state.fromCache ? m.att_proof_cached() : m.att_proof_download({ size: String(megabytes(modelBytes)) })}</p>
            <p>{m.att_proof_check()}</p>
          </div>}
          <div className="att-again">
            <button type="button" className="att-link-button" onClick={() => { setTake(undefined); transcriber.reset(); input.current?.click(); }}>{m.att_another()}</button>
            <button type="button" className="att-link-button" onClick={record}>{m.att_record_again()}</button>
          </div>
        </>}
      </section>
    )}
    <HowItWorks />
  </div>;
}
