// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { useCallback, useEffect, useRef, useState } from "react";
import { CaptureSettling, expectsSettling } from "../../mic-test/capture-settling";
import { drawVoiceLine, ringProgress, VoiceLine } from "../../mic-test/instrument";
import { capability, encodeWav, failureOf, MicEngine, type MicFailure } from "../../mic-test/mic-engine";
import { m } from "../../paraglide/messages";
import { clockTime } from "./formats";

/** The longest recording. At the limit it is transcribed as it is, nothing is lost. */
export const maxRecordingSeconds = 30 * 60;

type Phase = "asking" | "preparing" | "recording" | "finishing";

function failureText(failure: MicFailure) {
  switch (failure) {
    case "denied": return `${m.mic_denied_title()}. ${m.mic_denied_body()}`;
    case "no-device": return `${m.mic_nodevice_title()}. ${m.mic_nodevice_body()}`;
    case "busy": case "ended": return `${m.mic_busy_title()}. ${m.mic_busy_body()}`;
    default: return m.att_record_unsupported();
  }
}

const pad = (value: number) => String(value).padStart(2, "0");
/** recording-2026-12-24-15-30-05.wav, in the visitor's local time. */
function fileName(date = new Date()) {
  return `recording-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}.wav`;
}

/**
 * Records the microphone into a WAV file in the page's memory, with the mic test's engine. Safari
 * on a Mac needs some seconds before a microphone sounds right (CaptureSettling), so recording
 * starts only then. `engine` was created in the click: Safari starts audio from a gesture only.
 */
export function VoiceRecorder({ engine, onDone, onCancel, onFail }: {
  engine: MicEngine;
  onDone: (file: File) => void;
  onCancel: () => void;
  onFail: (reason: string) => void;
}) {
  const [phase, setPhase] = useState<Phase>("asking");
  const [percent, setPercent] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const scope = useRef<HTMLCanvasElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const handlers = useRef({ onDone, onFail });
  handlers.current = { onDone, onFail };

  const finish = useCallback(() => {
    setPhase((now) => now === "recording" ? "finishing" : now);
    engine.stopRecording();
  }, [engine]);

  useEffect(() => {
    let gone = false, frame = 0;
    const fail = (failure: MicFailure) => { if (!gone) handlers.current.onFail(failureText(failure)); };
    const ready = async () => {
      let whole = 0;
      const started = await engine.record((recorded) => {
        if (Math.floor(recorded) !== whole) { whole = Math.floor(recorded); setSeconds(whole); }
      }, ({ buffer }) => {
        if (gone) return;
        const file = new File([encodeWav(buffer.getChannelData(0), buffer.sampleRate)], fileName(), { type: "audio/wav" });
        handlers.current.onDone(file);
      }, maxRecordingSeconds);
      if (gone) return;
      if (!started) return fail("unsupported");
      setPhase("recording");
    };
    const watch = () => {
      const settling = new CaptureSettling(expectsSettling()), line = new VoiceLine();
      const glide = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      let last = 0, clock = -1, waited = 0, begun = false, ink = "";
      const tick = (now: number) => {
        frame = requestAnimationFrame(tick);
        const elapsed = last ? (now - last) / 1000 : 0, step = Math.min(0.05, elapsed);
        last = now;
        // Also keeps the engine on the channel that hears.
        const { peak } = engine.measure();
        if (!begun) {
          const time = engine.context.currentTime;
          if (settling.add(elapsed, time !== clock) === "settled") { begun = true; void ready(); }
          else { setPhase("preparing"); waited += step; setPercent(Math.round(ringProgress(waited) * 100)); }
          clock = time;
          return;
        }
        line.advance(step, peak);
        if (scope.current) drawVoiceLine(scope.current, line, glide, ink ||= getComputedStyle(scope.current).color);
      };
      frame = requestAnimationFrame(tick);
    };
    // An unplugged microphone ends the recording; what was said until then is kept.
    let ended = false;
    engine.onEnded = () => { ended = true; finish(); };
    const problem = capability();
    // After this effect, so a failure never changes the parent while it renders.
    void (problem ? Promise.reject(problem) : engine.open()).then(() => {
      if (gone) return;
      if (ended) return fail("ended");
      watch();
    }, (error: unknown) => fail(typeof error === "string" ? error as MicFailure : failureOf(error)));
    return () => { gone = true; cancelAnimationFrame(frame); engine.close(); };
  }, [engine, finish]);

  const recording = phase === "recording";
  useEffect(() => { if (recording) stopButton.current?.focus({ preventScroll: true }); }, [recording]);
  // Leaving by accident would lose the recording: the browser asks first.
  useEffect(() => {
    if (!recording) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [recording]);

  const status = phase === "asking" ? m.mic_state_starting() : phase === "preparing" ? m.mic_state_settling() : phase === "recording" ? m.att_record_live() : m.att_status_analyzing();
  return <div className="att-recorder" data-phase={phase} role="group" aria-label={m.att_record_label()}>
    <p className="att-recorder-figure" aria-hidden={phase === "asking" || undefined}>
      {recording || phase === "finishing" ? <><span className="att-recorder-dot" aria-hidden="true" /><span role="timer">{clockTime(seconds)}</span></>
        : <span>{percent}<small>%</small></span>}
    </p>
    <div className="att-recorder-line">
      {phase === "preparing" ? <progress className="att-progress" max={100} value={percent} aria-label={m.mic_preparing()} /> : <canvas ref={scope} aria-hidden="true" />}
    </div>
    <p className="att-recorder-status" role="status">{status}</p>
    <div className="att-actions">
      {(recording || phase === "finishing") && <button ref={stopButton} type="button" className="att-primary" disabled={!recording} onClick={finish}>{m.att_record_stop()}</button>}
      <button type="button" className="att-secondary" onClick={onCancel}>{recording ? m.att_record_discard() : m.att_cancel()}</button>
    </div>
  </div>;
}
