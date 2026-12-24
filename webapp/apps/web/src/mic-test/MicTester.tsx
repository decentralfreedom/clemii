// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { micTestPaths, siteOrigin, type SiteLanguage } from "../../shared/site";
import { ClemiiAvatar } from "../landing/ClemiiMascot";
import { m } from "../paraglide/messages";
import {
  MicEngine, capability, failureOf, floorDb, levelHint, noiseVerdict, recordSeconds,
  type LevelHint, type MicFailure,
} from "./mic-engine";

type Phase = { kind: "idle" } | { kind: "starting" } | { kind: "live" } | { kind: "failed"; failure: MicFailure };
type Device = { id: string; label: string };
type Noise = { kind: "none" } | { kind: "measuring"; left: number } | { kind: "done"; db: number };
type Take = { kind: "none" } | { kind: "recording"; seconds: number } | { kind: "recorded"; seconds: number } | { kind: "playing"; seconds: number };

const noiseSeconds = 3;
/** How long a peak counts for the level hint and the peak readout. */
const peakWindowMs = 2000;
/** How often the readout and its accessible value change; the bar itself moves every frame. */
const readoutMs = 250;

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
const meterShare = (db: number) => Math.min(1, Math.max(0, (db - floorDb) / -floorDb));

/** The page's microphone test: Start, pick a microphone, watch the level, measure noise, record, hear yourself. */
export function MicTester({ lang }: { lang: SiteLanguage }) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceId, setDeviceId] = useState("");
  const [hint, setHint] = useState<LevelHint | undefined>();
  const [noise, setNoise] = useState<Noise>({ kind: "none" });
  const [take, setTake] = useState<Take>({ kind: "none" });
  const [canRecord, setCanRecord] = useState(true);
  const [monitoring, setMonitoring] = useState(false);
  const [volume, setVolume] = useState(60);
  const [helpOpen, setHelpOpen] = useState(false);
  const engine = useRef<MicEngine | undefined>(undefined);
  const meter = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const peakMark = useRef<HTMLSpanElement>(null);
  const levelText = useRef<HTMLSpanElement>(null);
  const peakText = useRef<HTMLSpanElement>(null);
  const noisePower = useRef<number[] | undefined>(undefined);
  const helpButton = useRef<HTMLButtonElement>(null);
  const ids = { device: useId(), monitor: useId(), volume: useId(), meterLabel: useId() };
  const live = phase.kind === "live";

  const resetMeter = useCallback(() => {
    if (fill.current) fill.current.style.clipPath = "inset(0 100% 0 0)";
    if (peakMark.current) peakMark.current.style.left = "0px";
    if (levelText.current) levelText.current.textContent = "-";
    if (peakText.current) peakText.current.textContent = "-";
    meter.current?.setAttribute("aria-valuenow", String(floorDb));
    meter.current?.setAttribute("aria-valuetext", m.mic_meter_silent());
  }, []);

  /** Releases the microphone and returns the tool to its start. */
  const release = useCallback((next: Phase = { kind: "idle" }) => {
    engine.current?.close();
    engine.current = undefined;
    noisePower.current = undefined;
    setPhase(next);
    setHint(undefined);
    setNoise({ kind: "none" });
    setTake({ kind: "none" });
    setMonitoring(false);
    resetMeter();
  }, [resetMeter]);

  const refreshDevices = useCallback(async () => {
    const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    const inputs = all.filter((device) => device.kind === "audioinput" && device.deviceId);
    // Names stay on this page: they are shown to the visitor and never sent anywhere.
    setDevices(inputs.map((device, index) => ({ id: device.deviceId, label: device.label || m.mic_device_fallback({ number: index + 1 }) })));
  }, []);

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
    if (engine.current !== current) return;
    setPhase({ kind: "live" });
    reportStart(lang);
    setDeviceId(current.deviceId ?? "");
    void refreshDevices();
    void current.canRecord().then((supported) => { if (engine.current === current) setCanRecord(supported); });
  }

  async function chooseDevice(id: string) {
    const current = engine.current;
    if (!current) return;
    current.stopPlayback();
    current.stopRecording();
    setDeviceId(id);
    setNoise({ kind: "none" });
    try {
      await current.open(id);
      if (engine.current === current) setDeviceId(current.deviceId ?? id);
    } catch (error) {
      if (engine.current === current) release({ kind: "failed", failure: failureOf(error) });
    }
  }

  // The meter: every frame while live. Peaks of the last two seconds drive the hint and readout.
  useEffect(() => {
    if (!live) return;
    let frame = 0, lastReadout = 0;
    const peaks: Array<{ at: number; db: number }> = [];
    let shownHint: LevelHint | undefined;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const current = engine.current;
      if (!current) return;
      const { level, peak, power } = current.measure();
      noisePower.current?.push(power);
      peaks.push({ at: now, db: peak });
      while (peaks.length && peaks[0]!.at < now - peakWindowMs) peaks.shift();
      const recentPeak = Math.max(...peaks.map((entry) => entry.db));
      if (fill.current) fill.current.style.clipPath = `inset(0 ${100 - meterShare(level) * 100}% 0 0)`;
      // Kept inside the track: the mark is 3px wide.
      if (peakMark.current) peakMark.current.style.left = `calc(${meterShare(recentPeak)} * (100% - 3px))`;
      if (now - lastReadout < readoutMs) return;
      lastReadout = now;
      if (levelText.current) levelText.current.textContent = `${formatDb(level)} dBFS`;
      if (peakText.current) peakText.current.textContent = `${formatDb(recentPeak)} dBFS`;
      meter.current?.setAttribute("aria-valuenow", String(Math.round(Math.max(floorDb, level))));
      meter.current?.setAttribute("aria-valuetext", m.mic_meter_value({ level: formatDb(level), peak: formatDb(recentPeak) }));
      const next = levelHint(recentPeak);
      if (next !== shownHint) { shownHint = next; setHint(next); }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [live]);

  // Microphones plugged in or out while the test runs.
  useEffect(() => {
    if (!live) return;
    const changed = () => void refreshDevices();
    navigator.mediaDevices.addEventListener("devicechange", changed);
    return () => navigator.mediaDevices.removeEventListener("devicechange", changed);
  }, [live, refreshDevices]);

  useEffect(() => { engine.current?.setMonitor(monitoring ? volume / 100 : 0); }, [monitoring, volume, live]);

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

  async function toggleRecording() {
    const current = engine.current;
    if (!current) return;
    if (take.kind === "recording") return current.stopRecording();
    setTake({ kind: "recording", seconds: 0 });
    const started = await current.record(
      (seconds) => { if (engine.current === current) setTake({ kind: "recording", seconds }); },
      ({ seconds }) => { if (engine.current === current) setTake({ kind: "recorded", seconds }); },
    );
    if (!started && engine.current === current) { setCanRecord(false); setTake({ kind: "none" }); }
  }

  function togglePlayback() {
    const current = engine.current;
    if (!current || (take.kind !== "recorded" && take.kind !== "playing")) return;
    const seconds = take.seconds;
    if (take.kind === "playing") { current.stopPlayback(); return setTake({ kind: "recorded", seconds }); }
    if (current.play(() => { if (engine.current === current) setTake({ kind: "recorded", seconds }); })) setTake({ kind: "playing", seconds });
  }

  const failure = phase.kind === "failed" ? failureCopy(phase.failure, lang) : undefined;
  const status = phase.kind === "idle" ? m.mic_state_idle() : phase.kind === "starting" ? m.mic_state_starting() : phase.kind === "live" ? m.mic_state_live() : "";
  const hintText = hint === "quiet" ? m.mic_hint_quiet() : hint === "loud" ? m.mic_hint_loud() : hint === "good" ? m.mic_hint_good() : "";
  const shownSeconds = (seconds: number) => (Math.floor(seconds * 10) / 10).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  return <section className="mic-tool" aria-label={m.mic_tool_label()} data-phase={phase.kind}>
    <div className="mic-tool-head">
      <div className="mic-status-row">
        {/* clemii, the little brother who listens: decoration beside the status, which stays the message. */}
        <span className="mic-helper" aria-hidden="true"><ClemiiAvatar /></span>
        <div className="mic-status-stack">
          <div className="mic-status" role="status">
            {failure
              ? <div className="mic-failure"><strong>{failure.title}</strong><p>{failure.body}</p>
                {phase.kind === "failed" && phase.failure === "denied" && <button ref={helpButton} type="button" className="mic-link-button" aria-haspopup="dialog" onClick={() => setHelpOpen(true)}>{m.mic_denied_help()}</button>}
              </div>
              : <p>{status}</p>}
          </div>
          {/* Invisible copies of every status line in the same cell: the row keeps the height of the
              longest one, so nothing below moves when the test starts, at any width or language. */}
          {[m.mic_state_idle(), m.mic_state_starting(), m.mic_state_live()].map((text) => <p key={text} className="mic-status-sizer" aria-hidden="true">{text}</p>)}
        </div>
      </div>
      <button type="button" className={`mic-primary${live ? " is-live" : ""}`} aria-disabled={phase.kind === "starting" || undefined} onClick={() => void start()}>
        {live ? <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" /></svg> : <MicIcon />}
        {live ? m.mic_stop() : phase.kind === "failed" ? m.mic_try_again() : m.mic_start()}
      </button>
    </div>

    <div className="mic-device">
      <label htmlFor={ids.device}>{m.mic_device_label()}</label>
      <select id={ids.device} disabled={!live || !devices.length} value={live ? deviceId : ""} onChange={(event) => void chooseDevice(event.currentTarget.value)}>
        {live && devices.length ? devices.map((device) => <option key={device.id} value={device.id}>{device.label}</option>) : <option value="">{m.mic_device_default()}</option>}
      </select>
    </div>

    <div className="mic-meter-block">
      <span className="mic-meter-label" id={ids.meterLabel}>{m.mic_meter_label()}</span>
      <div ref={meter} className="mic-meter" role="meter" aria-labelledby={ids.meterLabel} aria-valuemin={floorDb} aria-valuemax={0} aria-valuenow={floorDb} aria-valuetext={m.mic_meter_silent()}>
        <span className="mic-meter-track"><span ref={fill} className="mic-meter-fill" /></span>
        <span ref={peakMark} className="mic-meter-peak" aria-hidden="true" />
      </div>
      <div className="mic-scale" aria-hidden="true">{[-60, -45, -30, -15, 0].map((db) => <span key={db} style={{ left: `${meterShare(db) * 100}%` }}>{db}</span>)}</div>
      <div className="mic-readout">
        <span>{m.mic_level()} <b ref={levelText}>-</b></span>
        <span>{m.mic_peak()} <b ref={peakText}>-</b></span>
      </div>
      <p className="mic-hint" data-hint={live ? hint : undefined} aria-live="polite">{live ? hintText : ""}</p>
    </div>

    <div className="mic-panels">
      <div className="mic-panel">
        <h2>{m.mic_noise_title()}</h2>
        <p aria-live="polite">{noise.kind === "measuring" ? m.mic_noise_measuring({ seconds: noise.left })
          : noise.kind === "done" ? noiseText(noise.db, lang) : m.mic_noise_none()}</p>
        <button type="button" className="mic-secondary" disabled={!live || noise.kind === "measuring"} onClick={measureNoise}>{m.mic_noise_measure()}</button>
      </div>
      <div className="mic-panel">
        <h2>{m.mic_record_title()}</h2>
        <p aria-live="polite">{!canRecord ? m.mic_record_unavailable()
          : take.kind === "recording" ? m.mic_recording({ seconds: Math.floor(take.seconds) })
          : take.kind === "playing" ? m.mic_playing()
          : take.kind === "recorded" ? m.mic_recorded({ seconds: shownSeconds(take.seconds) }) : m.mic_record_none()}</p>
        {take.kind === "recording" && <span className="mic-progress" aria-hidden="true"><span style={{ transform: `scaleX(${take.seconds / recordSeconds})` }} /></span>}
        <div className="mic-panel-actions">
          <button type="button" className="mic-secondary" disabled={!live || !canRecord || take.kind === "playing"} onClick={() => void toggleRecording()}>{take.kind === "recording" ? m.mic_record_stop() : m.mic_record()}</button>
          <button type="button" className="mic-secondary" disabled={!live || (take.kind !== "recorded" && take.kind !== "playing")} onClick={togglePlayback}>{take.kind === "playing" ? m.mic_play_stop() : m.mic_play()}</button>
        </div>
      </div>
      <div className="mic-panel">
        <h2>{m.mic_monitor_title()}</h2>
        <p className="mic-warning"><HeadphonesIcon />{m.mic_monitor_warning()}</p>
        <div className="mic-switch">
          <input id={ids.monitor} type="checkbox" role="switch" checked={monitoring} disabled={!live} onChange={(event) => setMonitoring(event.currentTarget.checked)} />
          <label htmlFor={ids.monitor}>{m.mic_monitor_toggle()}</label>
        </div>
        <div className="mic-volume">
          <label htmlFor={ids.volume}>{m.mic_monitor_volume()}</label>
          <input id={ids.volume} type="range" min={0} max={100} step={5} value={volume} disabled={!live || !monitoring} aria-valuetext={`${volume} %`} onChange={(event) => setVolume(Number(event.currentTarget.value))} />
        </div>
      </div>
    </div>
    {helpOpen && <AccessHelp onClose={() => { setHelpOpen(false); helpButton.current?.focus({ preventScroll: true }); }} />}
  </section>;
}

function noiseText(db: number, lang: SiteLanguage) {
  // Digital silence (a muted or virtual device) reads as below the meter's floor, not as -100.
  const value = db < -90 ? `< -90` : Math.round(db).toLocaleString(lang);
  const verdict = noiseVerdict(db);
  return verdict === "quiet" ? m.mic_noise_quiet({ value }) : verdict === "ok" ? m.mic_noise_ok({ value }) : m.mic_noise_loud({ value });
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

/** How to allow the microphone, in a dialog: the page itself never expands. */
function AccessHelp({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current!;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    element.showModal();
    return () => { element.close(); document.body.style.overflow = overflow; };
  }, []);
  const steps = [
    [m.mic_help_safari_title(), m.mic_help_safari()],
    [m.mic_help_chrome_title(), m.mic_help_chrome()],
    [m.mic_help_firefox_title(), m.mic_help_firefox()],
    [m.mic_help_macos_title(), m.mic_help_macos()],
    [m.mic_help_iphone_title(), m.mic_help_iphone()],
  ];
  return createPortal(<dialog ref={dialog} className="mic-help" aria-labelledby={titleId} onClose={onClose} onClick={(event) => {
    if (event.target !== event.currentTarget) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) event.currentTarget.close();
  }}>
    <button className="mic-help-close" type="button" aria-label={m.mic_help_close()} onClick={() => dialog.current?.close()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
    <h2 id={titleId}>{m.mic_help_title()}</h2>
    <p>{m.mic_help_intro()}</p>
    <dl>{steps.map(([title, body]) => <div key={title}><dt>{title}</dt><dd>{body}</dd></div>)}</dl>
  </dialog>, document.body);
}

function MicIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" /></svg>;
}

function HeadphonesIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15v-3a8 8 0 0 1 16 0v3" /><rect x="3.5" y="14" width="4.5" height="6.5" rx="1.8" /><rect x="16" y="14" width="4.5" height="6.5" rx="1.8" /></svg>;
}
