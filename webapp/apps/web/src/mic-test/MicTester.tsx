// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { micTestPaths, siteOrigin, type SiteLanguage } from "../../shared/site";
import { ClemiiAvatar } from "../landing/ClemiiMascot";
import { arcAt, arcPath, clearCanvas, drawDial, drawRing, drawVoiceLine, hotDb, meterShare, ringProgress, sweepAt, VoiceLine } from "./instrument";
import { CaptureSettling, expectsSettling } from "./capture-settling";
import { m } from "../paraglide/messages";
import {
  MicEngine, ReadinessCheck, capability, clipShareMax, encodeWav, failureOf, floorDb, levelHint, minSnrDb,
  noiseFloorMaxDb, noiseVerdict, quietPeakDb, rawProcessing, readinessSpeechSeconds, recordSeconds,
  type LevelHint, type MicFailure, type Processing, type ReadinessResult,
} from "./mic-engine";

type Phase = { kind: "idle" } | { kind: "starting" } | { kind: "live" } | { kind: "failed"; failure: MicFailure };
type Device = { id: string; label: string };
type Noise = { kind: "none" } | { kind: "measuring"; left: number } | { kind: "done"; db: number };
type Take = { kind: "none" } | { kind: "recording"; seconds: number } | { kind: "recorded"; seconds: number };
type Readiness = { kind: "listening"; seconds: number } | { kind: "done"; result: ReadinessResult };
type Slot = "a" | "b";
type Target = "take" | Slot;
type Sample = { buffer: AudioBuffer; seconds: number; label: string };
type Download = { url: string; name: string };
type Dialog = "help" | "device" | "readiness" | "hear" | "record" | "compare";
type Hear = "off" | "0" | "0.5" | "1" | "2";
type Settings = MediaTrackSettings & { label?: string; latency?: number };

const noiseSeconds = 3;
/** Each side of a comparison: long enough for a sentence, short enough to remember the first. */
const compareSeconds = 5;
/** How long a peak counts for the level hint and the peak readout. */
const peakWindowMs = 2000;
/** How often the readouts and the meter's accessible value change; the bar itself moves every frame. */
const readoutMs = 250;
/**
 * How fast the bar falls, in dB a second. It rises at once and falls like a hardware peak meter
 * (IEC 60268-10 type II falls 24 dB in 2.8 s; this is a little quicker), so the pauses between
 * words do not blank it.
 */
const fallDbPerSecond = 20;
const hearChoices: Hear[] = ["off", "0", "0.5", "1", "2"];

// One count per page load, when the microphone first goes live (server/analytics.ts). It carries
// the page only: no audio, device names or levels.
let reported = false;
function reportStart(lang: SiteLanguage) {
  if (reported) return;
  reported = true;
  void fetch(`/events/mic-test?page=${encodeURIComponent(micTestPaths[lang])}`, { method: "POST", keepalive: true }).catch(() => {});
}

// Samples can exceed full scale before the browser clips them; the readout stops at 0 dBFS.
const formatDb = (db: number) => db <= floorDb ? `< ${floorDb}` : Math.round(Math.min(0, db)).toString();
const zone = { from: meterShare(quietPeakDb), to: meterShare(hotDb) };
/** The ring's last capsules light up in this time once the microphone is ready. */
const ringFinishMs = 450;
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const pad = (value: number) => String(value).padStart(2, "0");
/** mic-test-2026-12-24-15-30-05.wav, in the visitor's local time. */
function fileName(date = new Date()) {
  return `mic-test-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}.wav`;
}

/** The page's microphone test: one instrument with the Start switch inside the meter it controls. */
export function MicTester({ lang }: { lang: SiteLanguage }) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceId, setDeviceId] = useState("");
  const [hint, setHint] = useState<LevelHint | undefined>();
  const [noise, setNoise] = useState<Noise>({ kind: "none" });
  const [take, setTake] = useState<Take>({ kind: "none" });
  const [recording, setRecording] = useState<Target | undefined>();
  const [playing, setPlaying] = useState<Target | undefined>();
  const [samples, setSamples] = useState<Partial<Record<Slot, Sample>>>({});
  const [compareProgress, setCompareProgress] = useState(0);
  const [download, setDownload] = useState<Download | undefined>();
  const [canRecord, setCanRecord] = useState(true);
  const [hear, setHear] = useState<Hear>("off");
  const [readiness, setReadiness] = useState<Readiness>({ kind: "listening", seconds: 0 });
  /** The browser is still setting up the microphone: readings do not count yet. */
  const [settling, setSettling] = useState(false);
  const [dialog, setDialog] = useState<Dialog | undefined>();
  const [settings, setSettings] = useState<Settings>({});
  const [processing, setProcessing] = useState<Processing>(rawProcessing);
  const engine = useRef<MicEngine | undefined>(undefined);
  const takeBuffer = useRef<AudioBuffer | undefined>(undefined);
  const readinessCheck = useRef(new ReadinessCheck());
  const capture = useRef(new CaptureSettling(false));
  const percent = useRef<HTMLSpanElement>(null);
  /** What the ring shows: at rest, filling, or its finish. */
  const ring = useRef<"asking" | "filling" | "finishing">("asking");
  const scope = useRef<HTMLCanvasElement>(null);
  const meter = useRef<HTMLDivElement>(null);
  const dial = useRef<HTMLCanvasElement>(null);
  const levelText = useRef<HTMLSpanElement>(null);
  const peakText = useRef<HTMLSpanElement>(null);
  const noisePower = useRef<number[] | undefined>(undefined);
  const opener = useRef<HTMLElement | null>(null);
  const ids = { device: useId(), compareDevice: useId(), meterLabel: useId(), hear: useId() };
  const live = phase.kind === "live";
  const busy = recording !== undefined;

  const resetMeter = useCallback(() => {
    clearCanvas(dial.current);
    for (const text of [levelText.current, peakText.current]) {
      if (!text) continue;
      text.textContent = m.mic_not_measured();
      text.dataset.empty = "";
    }
    clearCanvas(scope.current);
    meter.current?.removeAttribute("data-hot");
    meter.current?.setAttribute("aria-valuenow", String(floorDb));
    meter.current?.setAttribute("aria-valuetext", m.mic_meter_silent());
  }, []);

  const restartReadiness = useCallback(() => {
    readinessCheck.current = new ReadinessCheck();
    setReadiness({ kind: "listening", seconds: 0 });
  }, []);

  /** Every opening of a microphone can start the browser's setup anew. */
  const watchCapture = useCallback(() => {
    const expected = expectsSettling();
    capture.current = new CaptureSettling(expected);
    setSettling(expected);
    restartReadiness();
  }, [restartReadiness]);

  const replaceDownload = useCallback((next: Download | undefined) => {
    setDownload((previous) => {
      if (previous) URL.revokeObjectURL(previous.url);
      return next;
    });
  }, []);

  /** Releases the microphone and returns the tool to its start; recordings go with it. */
  const release = useCallback((next: Phase = { kind: "idle" }) => {
    engine.current?.close();
    engine.current = undefined;
    noisePower.current = undefined;
    takeBuffer.current = undefined;
    setPhase(next);
    setHint(undefined);
    setNoise({ kind: "none" });
    setTake({ kind: "none" });
    setRecording(undefined);
    setPlaying(undefined);
    setSamples({});
    setHear("off");
    setSettings({});
    setProcessing(rawProcessing);
    setDialog((open) => open === "help" ? open : undefined);
    replaceDownload(undefined);
    setSettling(false);
    restartReadiness();
    resetMeter();
  }, [replaceDownload, resetMeter, restartReadiness]);

  const refreshDevices = useCallback(async () => {
    const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    const inputs = all.filter((device) => device.kind === "audioinput" && device.deviceId);
    // Names stay on this page: they are shown to the visitor and never sent anywhere.
    setDevices(inputs.map((device, index) => ({ id: device.deviceId, label: device.label || m.mic_device_fallback({ number: index + 1 }) })));
  }, []);

  /**
   * Waits until the microphone delivers steady sound, so the instrument appears only when it can
   * run smoothly. Safari on a Mac needs about 5 seconds, other browsers none. False when the
   * test was stopped meanwhile.
   */
  function prepared(current: MicEngine) {
    watchCapture();
    const settlement = capture.current;
    return new Promise<boolean>((resolve) => {
      let last = 0, clock = -1, ready = 0;
      const tick = (now: number) => {
        if (engine.current !== current) return resolve(false);
        const time = current.context.currentTime;
        const elapsed = last ? now - last : 0;
        const state = settlement.add(elapsed / 1000, time !== clock);
        last = now;
        clock = time;
        if (state === "settling") { ring.current = "filling"; setSettling(true); }
        else {
          // After a preparation the ring completes before the instrument takes its place.
          if (ring.current === "filling") { ring.current = "finishing"; ready = now; }
          if (ring.current === "asking" || now - ready >= ringFinishMs) { setSettling(false); return resolve(true); }
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  async function start() {
    if (phase.kind === "starting") return;
    if (phase.kind === "live") return release();
    const unavailable = capability();
    if (unavailable) return setPhase({ kind: "failed", failure: unavailable });
    engine.current?.close();
    // Created in this click, before anything is awaited: Safari only starts audio from a user gesture.
    const current = new MicEngine();
    engine.current = current;
    current.onEnded = () => { if (engine.current === current) release({ kind: "failed", failure: "ended" }); };
    setPhase({ kind: "starting" });
    try {
      await current.open();
    } catch (error) {
      if (engine.current === current) release({ kind: "failed", failure: failureOf(error) });
      return;
    }
    if (engine.current !== current || !await prepared(current)) return;
    setPhase({ kind: "live" });
    reportStart(lang);
    setDeviceId(current.deviceId ?? "");
    setSettings(current.settings());
    void refreshDevices();
    void current.canRecord().then((supported) => { if (engine.current === current) setCanRecord(supported); });
  }

  /** Opens the microphone again, on another device or with other processing; what played stops. */
  async function reopen(id: string, next: Processing) {
    const current = engine.current;
    if (!current) return;
    current.stopPlayback();
    current.stopRecording();
    setPlaying(undefined);
    setNoise({ kind: "none" });
    // The switches show the request at once; the dialog then shows what the browser applied.
    setProcessing(next);
    try {
      await current.open(id || undefined, next);
      if (engine.current !== current) return;
      setDeviceId(current.deviceId ?? id);
      setSettings(current.settings());
      watchCapture();
    } catch (error) {
      if (engine.current === current) release({ kind: "failed", failure: failureOf(error) });
    }
  }

  function chooseDevice(id: string) {
    setDeviceId(id);
    void reopen(id, processing);
  }

  // The meter: every frame while live. Peaks of the last two seconds drive the hint and readout;
  // every frame also feeds the readiness check until it has its verdict.
  useEffect(() => {
    if (!live) return;
    // What the dial last drew: it is drawn again only when one of these visibly changes.
    let drawnFill = -1, drawnPeak = -1, drawnHot = false;
    const sweep = !reducedMotion();
    let liveSince = 0, lastClock = 0;
    let frame = 0, lastReadout = 0, lastFrame = 0, shownSeconds = -1, shown = floorDb;
    let shownCheck: ReadinessCheck | undefined;
    const peaks: Array<{ at: number; db: number }> = [];
    const voiceLine = new VoiceLine(), glide = !reducedMotion();
    let shownHint: LevelHint | undefined;
    // The line has one colour, the page's voice colour in either theme; the Peak readout says what
    // is too loud. Read once, never per frame.
    const dark = matchMedia("(prefers-color-scheme: dark)");
    let voice = "";
    const readColour = () => { voice = getComputedStyle(scope.current!).getPropertyValue("--ton-voice").trim(); };
    readColour();
    dark.addEventListener("change", readColour);
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const current = engine.current;
      if (!current) return;
      const { level, peak, power } = current.measure();
      // A hidden tab pauses frames; a long gap must not count as seconds of speech.
      const elapsed = lastFrame ? (now - lastFrame) / 1000 : 0, seconds = Math.min(0.1, elapsed);
      lastFrame = now;
      // Counted from the first frame drawn: Safari holds frames back while its permission dialog closes.
      liveSince ||= now;
      const clock = current.context.currentTime, before = capture.current.state;
      const state = capture.current.add(elapsed, clock !== lastClock);
      lastClock = clock;
      if (state !== before) {
        setSettling(state === "settling");
        if (before === "settling") { peaks.length = 0; restartReadiness(); }
      }
      noisePower.current?.push(power);
      peaks.push({ at: now, db: peak });
      voiceLine.advance(seconds, peak);
      drawVoiceLine(scope.current, voiceLine, glide, voice, voice);
      while (peaks.length && peaks[0]!.at < now - peakWindowMs) peaks.shift();
      const recentPeak = Math.max(...peaks.map((entry) => entry.db));
      shown = Math.max(level, shown - fallDbPerSecond * seconds);
      // The dial: redrawn only when the fill or the peak moves by a visible step (a quarter of a
      // percent, half a degree), and every frame of the power-on sweep.
      const fillShare = Math.round(meterShare(shown) * 400) / 400;
      const peakShare = Math.round(meterShare(recentPeak) * 540) / 540;
      const hot = recentPeak >= hotDb;
      const powerOn = sweep ? sweepAt(now - liveSince) : undefined;
      if (powerOn || fillShare !== drawnFill || peakShare !== drawnPeak || hot !== drawnHot) {
        drawnFill = fillShare; drawnPeak = peakShare; drawnHot = hot;
        drawDial(dial.current, { fill: fillShare, peak: peakShare, hot, sweep: powerOn });
      }
      const check = readinessCheck.current;
      if (check !== shownCheck) { shownCheck = check; shownSeconds = -1; }
      if (seconds && !check.done && state !== "settling") {
        const result = check.add(level, peak, seconds);
        if (result) setReadiness({ kind: "done", result });
        else if (Math.floor(check.speechSeconds) !== shownSeconds) {
          shownSeconds = Math.floor(check.speechSeconds);
          setReadiness({ kind: "listening", seconds: shownSeconds });
        }
      }
      if (now - lastReadout < readoutMs) return;
      lastReadout = now;
      // The level reads what the bar shows, so the number and the bar never disagree.
      for (const [text, db] of [[levelText.current, shown], [peakText.current, recentPeak]] as const) {
        if (!text) continue;
        text.textContent = formatDb(db);
        delete text.dataset.empty;
      }
      meter.current?.setAttribute("aria-valuenow", String(Math.round(Math.max(floorDb, shown))));
      meter.current?.setAttribute("aria-valuetext", m.mic_meter_value({ level: formatDb(shown), peak: formatDb(recentPeak) }));
      const next = state === "settling" ? undefined : levelHint(recentPeak);
      if (next !== shownHint) { shownHint = next; setHint(next); }
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); dark.removeEventListener("change", readColour); };
  }, [live, restartReadiness]);

  // While the browser asks for the microphone the ring rests: Safari holds every frame back for some
  // 0.3 s when its question opens and again when it closes, and only what moves can be seen to freeze.
  // The ring starts filling once frames arrive evenly again, or after 0.6 s on a slow display.
  useEffect(() => {
    if (phase.kind !== "starting") return;
    ring.current = "asking";
    const still = reducedMotion();
    let frame = 0, last = 0, shown = 0, filling = 0, finish = 0, even = 0, waited = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const elapsed = last ? now - last : 0;
      // A frame that comes late never makes the ring leap.
      let step = Math.min(50, elapsed) / 1000;
      last = now;
      if (ring.current !== "asking" && even < 4) {
        waited += elapsed;
        even = waited >= 600 ? 4 : elapsed < 25 ? even + 1 : 0;
      }
      if (even < 4) step = 0;
      shown += step;
      if (ring.current === "filling") filling += step;
      if (ring.current === "finishing") finish = Math.min(1, finish + step * 1000 / (ringFinishMs * 0.8));
      const reached = ringProgress(filling), progress = reached + (1 - reached) * finish * (2 - finish);
      // With reduced motion the ring only fills.
      drawRing(dial.current, still ? 0 : shown, progress);
      const text = String(Math.round(progress * 100));
      if (percent.current && percent.current.textContent !== text) percent.current.textContent = text;
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); clearCanvas(dial.current); };
  }, [phase.kind]);

  // Microphones plugged in or out while the test runs.
  useEffect(() => {
    if (!live) return;
    const changed = () => void refreshDevices();
    navigator.mediaDevices.addEventListener("devicechange", changed);
    return () => navigator.mediaDevices.removeEventListener("devicechange", changed);
  }, [live, refreshDevices]);

  useEffect(() => { engine.current?.setMonitor(hear === "off" ? undefined : Number(hear)); }, [hear, live]);

  // Leaving the page, by link, history or closing the tab, releases the microphone.
  useEffect(() => {
    const leave = () => release();
    addEventListener("pagehide", leave);
    return () => { removeEventListener("pagehide", leave); engine.current?.close(); engine.current = undefined; };
  }, [release]);

  function measureNoise() {
    if (!live || noise.kind === "measuring") return;
    noisePower.current = [];
    setNoise({ kind: "measuring", left: noiseSeconds });
    let left = noiseSeconds;
    const timer = setInterval(() => {
      left -= 1;
      if (!engine.current || !noisePower.current) return clearInterval(timer);
      if (left > 0) return setNoise({ kind: "measuring", left });
      clearInterval(timer);
      const powers = noisePower.current;
      noisePower.current = undefined;
      // The quieter half of the frames: a cough or a click during the measurement does not count.
      const sorted = [...powers].sort((a, b) => a - b).slice(0, Math.max(1, Math.ceil(powers.length / 2)));
      const mean = sorted.reduce((sum, power) => sum + power, 0) / sorted.length;
      setNoise({ kind: "done", db: Math.max(-100, 10 * Math.log10(Math.max(mean, 1e-10))) });
    }, 1000);
  }

  async function toggleRecording(target: Target) {
    const current = engine.current;
    if (!current) return;
    if (recording === target) return current.stopRecording();
    if (recording) return;
    current.stopPlayback();
    setPlaying(undefined);
    setRecording(target);
    if (target === "take") setTake({ kind: "recording", seconds: 0 });
    else setCompareProgress(0);
    const label = devices.find((device) => device.id === deviceId)?.label || current.settings().label || "";
    const started = await current.record(
      (seconds) => {
        if (engine.current !== current) return;
        if (target === "take") setTake({ kind: "recording", seconds });
        else setCompareProgress(seconds);
      },
      ({ seconds, buffer }) => {
        if (engine.current !== current) return;
        setRecording(undefined);
        if (target !== "take") return setSamples((previous) => ({ ...previous, [target]: { buffer, seconds, label } }));
        takeBuffer.current = buffer;
        setTake({ kind: "recorded", seconds });
        // Encoded here from the captured samples; it becomes a file only if the visitor saves it.
        const wav = new Blob([encodeWav(buffer.getChannelData(0), buffer.sampleRate)], { type: "audio/wav" });
        replaceDownload({ url: URL.createObjectURL(wav), name: fileName() });
      },
      target === "take" ? recordSeconds : compareSeconds,
    );
    if (!started && engine.current === current) {
      setCanRecord(false);
      setRecording(undefined);
      setTake({ kind: "none" });
    }
  }

  function stopPlaying() {
    engine.current?.stopPlayback();
    setPlaying(undefined);
  }

  function playTake() {
    const current = engine.current, buffer = takeBuffer.current;
    if (playing) return stopPlaying();
    if (current && buffer && current.play(buffer, () => { if (engine.current === current) setPlaying(undefined); })) setPlaying("take");
  }

  /** A, then B, from memory: the quickest way to hear two microphones side by side. */
  function playComparison() {
    const current = engine.current, a = samples.a, b = samples.b;
    if (playing) return stopPlaying();
    if (!current || !a || !b) return;
    const playB = () => {
      if (engine.current !== current) return;
      if (current.play(b.buffer, () => { if (engine.current === current) setPlaying(undefined); })) setPlaying("b");
    };
    if (current.play(a.buffer, playB)) setPlaying("a");
  }

  function openDialog(kind: Dialog, from: HTMLElement) {
    opener.current = from;
    if (kind === "device" && engine.current) setSettings(engine.current.settings());
    setDialog(kind);
  }
  // Focus goes back once the modal dialog has closed: nothing outside it can take focus before.
  const closeDialog = () => { setDialog(undefined); requestAnimationFrame(() => opener.current?.focus({ preventScroll: true })); };

  /** The browser has the microphone but is still setting it up: the switch shows how far it is. */
  const preparing = phase.kind === "starting" && settling;
  const failure = phase.kind === "failed" ? failureCopy(phase.failure, lang) : undefined;
  const playingSample = playing === "a" || playing === "b" ? samples[playing] : undefined;
  const status = recording ? m.mic_state_recording()
    : playing === "take" ? m.mic_playing()
    : playingSample ? m.mic_compare_playing({ slot: playing!.toUpperCase(), name: playingSample.label || "-" })
    : phase.kind === "live" ? settling ? m.mic_state_settling() : m.mic_state_live() : "";
  const hintText = hint === "quiet" ? m.mic_hint_quiet() : hint === "loud" ? m.mic_hint_loud() : hint === "good" ? m.mic_hint_good() : "";
  const number = (value: number, digits = 0) => value.toLocaleString(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const shownSeconds = (seconds: number) => number(Math.floor(seconds * 10) / 10, 1);
  const result = readiness.kind === "done" ? readiness.result : undefined;
  const dbText = (db: number) => db < -90 ? "< -90" : number(Math.round(db));
  const takeCaption = !canRecord ? m.mic_record_unavailable()
    : take.kind === "recording" ? m.mic_recording({ seconds: Math.floor(take.seconds) })
    : take.kind === "recorded" ? m.mic_recorded({ seconds: shownSeconds(take.seconds) }) : m.mic_record_none();

  const deviceName = devices.find((device) => device.id === deviceId)?.label || settings.label || m.mic_device_default();
  const hearLabel = (choice: Hear) => choice === "off" ? m.mic_monitor_off() : choice === "0" ? m.mic_monitor_live() : m.mic_monitor_delay({ seconds: number(Number(choice), choice === "0.5" ? 1 : 0) });
  const devicePicker = (id: string) => <select id={id} className="mic-select" disabled={!live || !devices.length || busy} value={live ? deviceId : ""} onChange={(event) => chooseDevice(event.currentTarget.value)}>
    {live && devices.length ? devices.map((device) => <option key={device.id} value={device.id}>{device.label}</option>) : <option value="">{m.mic_device_default()}</option>}
  </select>;
  const idleLine = phase.kind === "starting" ? settling ? m.mic_state_settling() : m.mic_state_starting() : m.mic_idle_promise({ seconds: readinessSpeechSeconds });

  return <section className="mic-tool" aria-label={m.mic_tool_label()} data-phase={phase.kind} data-activity={recording ? "recording" : playing ? "playing" : undefined}>
    {/* The band: the voice runs up to the needle, which marks now; what comes is still dots. */}
    <div className="mic-scope" aria-hidden="true"><canvas ref={scope} /><i className="ton-needle" /></div>

    {/* The black panel. At rest it is the switch alone; switched on that becomes Stop, and the
        meter it controls draws in around it: the thing you press is the thing that listens. */}
    <div className="mic-panel">
    <div className="mic-object">
      <span className="mic-sr" id={ids.meterLabel}>{m.mic_meter_label()}</span>
      <div ref={meter} className="mic-meter" role="meter" aria-labelledby={ids.meterLabel} aria-valuemin={floorDb} aria-valuemax={0} aria-valuenow={floorDb} aria-valuetext={m.mic_meter_silent()}>
        {/* The scale is static SVG, there before any script runs; what moves is drawn on the
            canvas above it. */}
        <svg viewBox="0 0 320 320" aria-hidden="true">
          <path className="mic-arc-track" d={arcPath()} />
          <path className="mic-arc-zone" d={arcPath(zone.from, zone.to)} />
          {[-60, -30, 0].map((db) => <text key={db} className="mic-arc-figure" {...arcAt(meterShare(db), 124)}>{db}</text>)}
        </svg>
        <canvas ref={dial} className="mic-dial" aria-hidden="true" />
      </div>
      <button type="button" className="mic-power" aria-disabled={phase.kind === "starting" || undefined} data-preparing={preparing || undefined} onClick={() => void start()}>
        {preparing
          ? <span className="mic-percent" aria-hidden="true"><span ref={percent}>0</span><small>%</small></span>
          : <span className="mic-power-face" aria-hidden="true">{live ? <StopIcon /> : <i />}</span>}
        <span className="mic-power-label">{preparing ? m.mic_preparing() : live ? m.mic_stop() : phase.kind === "failed" ? m.mic_try_again() : m.mic_start()}</span>
      </button>
    </div>

    {/* The answer: the little brother says what is happening, and later the verdict. */}
    <div className="mic-status-row">
      <span className="mic-helper" aria-hidden="true"><ClemiiAvatar /></span>
      <div className="mic-status-stack">
        <div className="mic-status" role="status">
          {failure
            ? <div className="mic-failure"><strong>{failure.title}</strong><p>{failure.body}</p>
              {phase.kind === "failed" && phase.failure === "denied" && <button type="button" className="mic-link-button" aria-haspopup="dialog" onClick={(event) => openDialog("help", event.currentTarget)}>{m.mic_denied_help()}</button>}
            </div>
            : <p data-verdict={live && result ? result.verdict : undefined}>{live ? result && !busy && !playing ? verdictLine(result.verdict) : status : idleLine}</p>}
          {live && result && <button type="button" className="mic-text-button mic-again" onClick={restartReadiness}>{m.mic_ready_again()}</button>}
        </div>
      </div>
    </div>

    <div className="mic-layer mic-idle" inert={live}>
      {preparing ? <button type="button" className="mic-text-button" onClick={() => release()}>{m.mic_cancel()}</button>
        : !failure && <button type="button" className="mic-text-button" aria-haspopup="dialog" onClick={(event) => openDialog("readiness", event.currentTarget)}>{m.mic_ready_how()}</button>}
    </div>
    {/* During the test the title gives way to the voice; its promise stays here. */}
    <p className="mic-live-note" aria-hidden="true">{m.mic_private()}</p>
    </div>

    <div className="mic-layer mic-live" inert={!live}>
      {/* The console: four figures and, under them, four keys. */}
      <div className="mic-readouts">
        <Figure label={m.mic_level()} caption={m.mic_level_caption()}>
          <span ref={levelText} data-empty="">{m.mic_not_measured()}</span><small>dBFS</small>
        </Figure>
        <Figure label={m.mic_peak()} caption={<span className="mic-hint" data-hint={live ? hint : undefined} aria-live="polite">{live && hintText ? hintText : m.mic_peak_caption()}</span>}>
          <span ref={peakText} data-empty="">{m.mic_not_measured()}</span><small>dBFS</small>
        </Figure>
        <Figure label={m.mic_noise_title()}
          action={<button type="button" className="mic-text-button" disabled={!live || settling || noise.kind === "measuring"} aria-label={m.mic_noise_measure()} onClick={measureNoise}>{m.mic_noise_measure_short()}</button>}
          caption={<span aria-live="polite">{noise.kind === "measuring" ? m.mic_noise_measuring({ seconds: noise.left })
            : noise.kind === "done" ? noiseCaption(noise.db) : m.mic_noise_none()}</span>}>
          {noise.kind === "done" ? <><span>{dbText(noise.db)}</span><small>dBFS</small></> : <span data-empty="">{m.mic_not_measured()}</span>}
        </Figure>
        <Figure label={m.mic_ready_label()}
          action={<button type="button" className="mic-text-button" aria-haspopup="dialog" onClick={(event) => openDialog("readiness", event.currentTarget)}>{m.mic_ready_details()}</button>}
          caption={result ? m.mic_ready_numbers({ peak: dbText(result.speechPeak), noise: dbText(result.noiseFloor), snr: number(Math.round(result.snr)) }) : m.mic_ready_listening()}>
          {/* Announced once, when the verdict arrives; the seconds counting up are not. */}
          <span className="mic-sr" aria-live="polite">{live && result ? verdictTitle(result.verdict) : ""}</span>
          <span className="mic-verdict" data-verdict={live ? result?.verdict : undefined}>{result ? verdictTitle(result.verdict)
            : <>{number(readiness.kind === "listening" ? readiness.seconds : 0)}<small>{m.mic_ready_of({ seconds: readinessSpeechSeconds })}</small></>}</span>
          <span className="mic-check" aria-hidden="true"><span style={{ transform: `scaleX(${result ? 1 : readiness.kind === "listening" ? readiness.seconds / readinessSpeechSeconds : 0})` }} /></span>
        </Figure>
      </div>

      {/* Tools: four keys, each opening its sheet. The page itself never expands. */}
      <div className="mic-tools">
        <button type="button" className="mic-pill" aria-haspopup="dialog" onClick={(event) => openDialog("device", event.currentTarget)}>
          <MicIcon /><span className="mic-pill-text"><span className="mic-pill-label">{m.mic_device_label()}</span><span className="mic-pill-value">{deviceName}</span></span>
        </button>
        <button type="button" className="mic-pill" data-on={hear !== "off" || undefined} aria-haspopup="dialog" onClick={(event) => openDialog("hear", event.currentTarget)}>
          <HeadphonesIcon /><span className="mic-pill-text"><span className="mic-pill-label">{m.mic_monitor_title()}</span><span className="mic-pill-value">{hearLabel(hear)}</span></span>
        </button>
        <button type="button" className="mic-pill" data-active={recording === "take" || undefined} aria-haspopup="dialog" onClick={(event) => openDialog("record", event.currentTarget)}>
          <span className="mic-dot" aria-hidden="true" /><span className="mic-pill-text"><span className="mic-pill-label">{m.mic_record_title()}</span><span className="mic-pill-value">{take.kind === "none" && canRecord ? m.mic_record() : takeCaption}</span></span>
        </button>
        <button type="button" className="mic-pill" data-active={recording === "a" || recording === "b" || undefined} aria-haspopup="dialog" onClick={(event) => openDialog("compare", event.currentTarget)}>
          <CompareIcon /><span className="mic-pill-text"><span className="mic-pill-label">{m.mic_compare_title()}</span><span className="mic-pill-value">{samples.a || samples.b ? compareCaption(samples) : "A / B"}</span></span>
        </button>
      </div>
    </div>

    {dialog === "help" && <AccessHelp onClose={closeDialog} />}
    {dialog === "device" && <Sheet title={m.mic_device_label()} onClose={closeDialog}>
      <p>{m.mic_details_intro()}</p>
      <label className="mic-sheet-label" htmlFor={ids.device}>{m.mic_device_label()}</label>
      {devicePicker(ids.device)}
      <dl className="mic-facts">
        <Fact term={m.mic_details_rate()} value={settings.sampleRate ? `${number(settings.sampleRate)} Hz` : m.mic_not_reported()} />
        <Fact term={m.mic_details_channels()} value={settings.channelCount ? number(settings.channelCount) : m.mic_not_reported()} />
        <Fact term={m.mic_details_latency()} value={typeof settings.latency === "number" ? `${number(settings.latency * 1000, 1)} ms` : m.mic_not_reported()} />
      </dl>
      <h3>{m.mic_details_processing()}</h3>
      <div className="mic-switches">
        {(["echoCancellation", "noiseSuppression", "autoGainControl"] as const).map((key) => <ProcessingSwitch key={key}
          label={key === "echoCancellation" ? m.mic_details_echo() : key === "noiseSuppression" ? m.mic_details_noise() : m.mic_details_gain()}
          requested={processing[key]} applied={settings[key] as boolean | undefined}
          onChange={(value) => void reopen(deviceId, { ...processing, [key]: value })} />)}
      </div>
    </Sheet>}
    {dialog === "hear" && <Sheet title={m.mic_monitor_title()} onClose={closeDialog}>
      <p>{m.mic_monitor_warning()}</p>
      <fieldset className="mic-fieldset" disabled={!live}>
        <legend className="mic-sr">{m.mic_monitor_title()}</legend>
        <div className="mic-segments">
          {hearChoices.map((choice) => <label key={choice} className="mic-segment">
            <input type="radio" name={ids.hear} value={choice} checked={hear === choice} onChange={() => setHear(choice)} />
            <span>{hearLabel(choice)}</span>
          </label>)}
        </div>
      </fieldset>
    </Sheet>}
    {dialog === "record" && <Sheet title={m.mic_record_title()} onClose={closeDialog}>
      <p aria-live="polite">{takeCaption}</p>
      <div className="mic-sheet-buttons">
        <button type="button" className="mic-button mic-button-primary" data-active={recording === "take" || undefined} disabled={!live || settling || !canRecord || (busy && recording !== "take")} onClick={() => void toggleRecording("take")}>
          <span className="mic-dot" aria-hidden="true" />{recording === "take" ? m.mic_record_stop() : m.mic_record()}
        </button>
        <button type="button" className="mic-button" disabled={!live || busy || take.kind !== "recorded" || (playing !== undefined && playing !== "take")} onClick={playTake}>{playing === "take" ? m.mic_play_stop() : m.mic_play()}</button>
        {download && live && !busy
          ? <a className="mic-button" href={download.url} download={download.name}><DownloadIcon />{m.mic_save()}</a>
          : <span className="mic-button" aria-disabled="true"><DownloadIcon />{m.mic_save()}</span>}
      </div>
      <span className="mic-progress" aria-hidden="true"><span style={{ transform: `scaleX(${take.kind === "recording" ? take.seconds / recordSeconds : 0})` }} /></span>
    </Sheet>}
    {dialog === "compare" && <Sheet title={m.mic_compare_title()} onClose={closeDialog}>
      <p aria-live="polite">{compareCaption(samples)}</p>
      <label className="mic-sheet-label" htmlFor={ids.compareDevice}>{m.mic_device_label()}</label>
      {devicePicker(ids.compareDevice)}
      <div className="mic-sheet-buttons">
        {(["a", "b"] as const).map((slot) => <button key={slot} type="button" className="mic-button" data-active={recording === slot || undefined} disabled={!live || settling || !canRecord || (busy && recording !== slot) || playing !== undefined} onClick={() => void toggleRecording(slot)}>
          <span className="mic-dot" aria-hidden="true" />{recording === slot ? m.mic_record_stop() : m.mic_compare_record({ slot: slot.toUpperCase() })}
        </button>)}
        <button type="button" className="mic-button" disabled={!live || busy || !samples.a || !samples.b || playing === "take"} onClick={playComparison}>{playing === "a" || playing === "b" ? m.mic_play_stop() : m.mic_compare_play()}</button>
      </div>
      <span className="mic-progress" aria-hidden="true"><span style={{ transform: `scaleX(${recording === "a" || recording === "b" ? compareProgress / compareSeconds : 0})` }} /></span>
    </Sheet>}
    {/* Before a verdict, Details explains what the check measures and against which targets. */}
    {dialog === "readiness" && <Sheet title={m.mic_ready_title()} onClose={closeDialog}>
      {live && result
        ? <p className="mic-sheet-verdict" data-verdict={result.verdict}><strong>{verdictTitle(result.verdict)}.</strong> {verdictAdvice(result.verdict)}</p>
        : <p>{m.mic_ready_intro({ seconds: readinessSpeechSeconds })}</p>}
      <table className="mic-table">
        <thead><tr><th scope="col">{m.mic_ready_measure()}</th>{live && result && <th scope="col">{m.mic_ready_yours()}</th>}<th scope="col">{m.mic_ready_target()}</th></tr></thead>
        <tbody>
          {([
            [m.mic_ready_peak(), (r: ReadinessResult) => `${dbText(r.speechPeak)} dBFS`, m.mic_ready_peak_target({ min: quietPeakDb, max: hotDb })],
            [m.mic_noise_title(), (r: ReadinessResult) => `${dbText(r.noiseFloor)} dBFS`, m.mic_ready_noise_target({ max: noiseFloorMaxDb })],
            [m.mic_ready_snr(), (r: ReadinessResult) => `${number(Math.round(r.snr))} dB`, m.mic_ready_snr_target({ min: minSnrDb })],
            [m.mic_ready_clipping(), (r: ReadinessResult) => `${number(r.clipShare * 100, 1)} %`, m.mic_ready_clip_target({ max: number(clipShareMax * 100) })],
            [m.mic_ready_speech(), (r: ReadinessResult) => `${number(r.speechSeconds, 1)} s`, `${number(readinessSpeechSeconds)} s`],
          ] as const).map(([name, yours, target]) => <tr key={name}><th scope="row">{name}</th>{live && result && <td>{yours(result)}</td>}<td>{target}</td></tr>)}
        </tbody>
      </table>
      {live && result && <div className="mic-sheet-actions">
        <button type="button" className="mic-button" onClick={() => { restartReadiness(); closeDialog(); }}>{m.mic_ready_again()}</button>
      </div>}
      <p className="mic-sheet-note"><ClemiiNote lang={lang} /></p>
    </Sheet>}
  </section>;
}

/** One figure: a quiet label, a large value in tabular figures, one line of explanation. */
function Figure({ label, action, caption, children }: { label: string; action?: ReactNode; caption: ReactNode; children: ReactNode }) {
  return <div className="mic-cell">
    <div className="mic-cell-head"><span className="mic-label">{label}</span>{action}</div>
    <span className="mic-value">{children}</span>
    <div className="mic-caption">{caption}</div>
  </div>;
}

function Fact({ term, value }: { term: string; value: string }) {
  return <div><dt>{term}</dt><dd>{value}</dd></div>;
}

function ProcessingSwitch({ label, requested, applied, onChange }: { label: string; requested: boolean; applied: boolean | undefined; onChange: (value: boolean) => void }) {
  const id = useId();
  return <div className="mic-switch">
    <input id={id} type="checkbox" role="switch" checked={requested} onChange={(event) => onChange(event.currentTarget.checked)} />
    <label htmlFor={id}>{label}</label>
    <span className="mic-applied">{m.mic_details_applied({ value: applied === undefined ? m.mic_not_reported() : applied ? m.mic_on() : m.mic_off() })}</span>
  </div>;
}

/** The honest pointer to clemii: what it does and which computers it runs on. */
function ClemiiNote({ lang }: { lang: SiteLanguage }) {
  const [before, link, after] = m.mic_ready_clemii().split(/\[([^\]]+)\]/);
  return <>{before}<a href={lang === "de" ? "/de" : "/"}>{link}</a>{after}</>;
}

function verdictTitle(verdict: ReadinessResult["verdict"]) {
  return verdict === "ready" ? m.mic_ready_ok() : verdict === "quiet" ? m.mic_ready_quiet() : verdict === "noise" ? m.mic_ready_noise() : m.mic_ready_clip();
}

/** The verdict as the little brother says it: always one sentence. */
function verdictLine(verdict: ReadinessResult["verdict"]) {
  return verdict === "ready" ? m.mic_say_ready() : verdict === "quiet" ? m.mic_say_quiet() : verdict === "noise" ? m.mic_say_noise() : m.mic_say_clip();
}

function verdictAdvice(verdict: ReadinessResult["verdict"]) {
  return verdict === "ready" ? m.mic_ready_ok_advice() : verdict === "quiet" ? m.mic_ready_quiet_advice() : verdict === "noise" ? m.mic_ready_noise_advice() : m.mic_ready_clip_advice();
}

function noiseCaption(db: number) {
  const verdict = noiseVerdict(db);
  return verdict === "quiet" ? m.mic_noise_quiet() : verdict === "ok" ? m.mic_noise_ok() : m.mic_noise_loud();
}

function compareCaption(samples: Partial<Record<Slot, Sample>>) {
  if (!samples.a && !samples.b) return m.mic_compare_none();
  const side = (slot: Slot) => `${slot.toUpperCase()}: ${samples[slot]?.label || "-"}`;
  return `${side("a")} · ${side("b")}`;
}

function failureCopy(failure: MicFailure, lang: SiteLanguage) {
  switch (failure) {
    case "denied": return { title: m.mic_denied_title(), body: m.mic_denied_body() };
    case "no-device": return { title: m.mic_nodevice_title(), body: m.mic_nodevice_body() };
    case "ended": return { title: m.mic_ended_title(), body: m.mic_ended_body() };
    case "insecure": return { title: m.mic_insecure_title(), body: m.mic_insecure_body({ url: `${siteOrigin}${micTestPaths[lang]}` }) };
    case "unsupported": return { title: m.mic_unsupported_title(), body: m.mic_unsupported_body() };
    default: return { title: m.mic_busy_title(), body: m.mic_busy_body() };
  }
}

/** A modal sheet: detail opens here, the page itself never expands. */
function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current!;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    element.showModal();
    return () => { element.close(); document.body.style.overflow = overflow; };
  }, []);
  return createPortal(<dialog ref={dialog} className="mic-sheet" aria-labelledby={titleId} onClose={onClose} onClick={(event) => {
    if (event.target !== event.currentTarget) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) event.currentTarget.close();
  }}>
    <button className="mic-sheet-close" type="button" aria-label={m.mic_help_close()} onClick={() => dialog.current?.close()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
    <h2 id={titleId}>{title}</h2>
    {children}
  </dialog>, document.body);
}

/** How to allow the microphone. */
function AccessHelp({ onClose }: { onClose: () => void }) {
  const steps = [
    [m.mic_help_safari_title(), m.mic_help_safari()],
    [m.mic_help_chrome_title(), m.mic_help_chrome()],
    [m.mic_help_firefox_title(), m.mic_help_firefox()],
    [m.mic_help_macos_title(), m.mic_help_macos()],
    [m.mic_help_iphone_title(), m.mic_help_iphone()],
  ];
  return <Sheet title={m.mic_help_title()} onClose={onClose}>
    <p>{m.mic_help_intro()}</p>
    <dl className="mic-steps">{steps.map(([title, body]) => <div key={title}><dt>{title}</dt><dd>{body}</dd></div>)}</dl>
  </Sheet>;
}

function MicIcon() {
  return <svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" /></svg>;
}

function StopIcon() {
  return <svg viewBox="0 0 24 24" className="is-solid"><rect x="7" y="7" width="10" height="10" rx="1.5" /></svg>;
}

function DownloadIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19.5h14" /></svg>;
}

function HeadphonesIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15v-3a8 8 0 0 1 16 0v3" /><rect x="3.5" y="14" width="4.5" height="6.5" rx="1.8" /><rect x="16" y="14" width="4.5" height="6.5" rx="1.8" /></svg>;
}

function CompareIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="12" r="5.5" /><circle cx="15" cy="12" r="5.5" /></svg>;
}
