// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The microphone test's audio, all in the browser with the Web Audio API: no speech model, no
// upload, no storage. The microphone feeds a level analyser, an optional monitor to the speakers
// or headphones, and while recording a capture worklet whose samples stay in this tab's memory.
// Playback is an AudioBufferSourceNode, not an <audio> element: the site's Content-Security-Policy
// allows no blob: media, and the recording never needs to become a file.
// no-inline: a small file would otherwise become a data: URL, which the policy refuses for scripts.
import captureWorklet from "./capture-worklet.js?url&no-inline";

export type MicFailure = "denied" | "no-device" | "busy" | "ended" | "insecure" | "unsupported";

/** The quietest level the meter shows; anything below reads as silence. */
export const floorDb = -60;
/** Recordings stop by themselves after this long. */
export const recordSeconds = 10;

/** Decibels relative to full scale of an amplitude (0 to 1), never below -100. */
export const toDbfs = (amplitude: number) => Math.max(-100, 20 * Math.log10(Math.max(amplitude, 1e-5)));

export type LevelHint = "quiet" | "good" | "loud";
/** What a recent peak says about the level: speech should peak between -30 and -1 dBFS. */
export function levelHint(recentPeakDb: number): LevelHint {
  if (recentPeakDb >= -1) return "loud";
  return recentPeakDb < -30 ? "quiet" : "good";
}

export type NoiseVerdict = "quiet" | "ok" | "loud";
export const noiseVerdict = (db: number): NoiseVerdict => db < -60 ? "quiet" : db <= -45 ? "ok" : "loud";

/** Why getUserMedia failed, in the words the page uses. */
export function failureOf(error: unknown): MicFailure {
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") return "no-device";
  return "busy";
}

/** Whether this browser can run the test at all, checked before asking for the microphone. */
export function capability(): MicFailure | undefined {
  if (!window.isSecureContext) return "insecure";
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === "undefined") return "unsupported";
  return undefined;
}

export type Recording = { seconds: number };

export class MicEngine {
  readonly context: AudioContext;
  private readonly analyser: AnalyserNode;
  private readonly monitor: GainNode;
  /** A silent path to the output, so browsers keep pulling the capture worklet. */
  private readonly sink: GainNode;
  private readonly samples: Float32Array<ArrayBuffer>;
  private readonly worklet: Promise<boolean>;
  private stream: MediaStream | undefined;
  private source: MediaStreamAudioSourceNode | undefined;
  private capture: AudioWorkletNode | undefined;
  private finishRecording: (() => void) | undefined;
  private recorded: AudioBuffer | undefined;
  private playback: AudioBufferSourceNode | undefined;
  private closed = false;
  /** Called when the microphone goes away by itself (unplugged, taken by the system). */
  onEnded: () => void = () => {};

  /** Create it in the click that starts the test: Safari only lets a user gesture start audio. */
  constructor() {
    this.context = new AudioContext();
    void this.context.resume().catch(() => {});
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 2048;
    this.samples = new Float32Array(this.analyser.fftSize);
    this.monitor = this.context.createGain();
    this.monitor.gain.value = 0;
    this.monitor.connect(this.context.destination);
    this.sink = this.context.createGain();
    this.sink.gain.value = 0;
    this.sink.connect(this.context.destination);
    this.worklet = this.context.audioWorklet
      ? this.context.audioWorklet.addModule(captureWorklet).then(() => true, () => false)
      : Promise.resolve(false);
  }

  /** Opens a microphone (the system default without an id), replacing the current one. */
  async open(deviceId?: string) {
    // The raw signal: noise suppression and automatic gain would hide a quiet or noisy microphone.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      },
    });
    if (this.closed) { stopTracks(stream); return; }
    this.detach();
    this.stream = stream;
    this.source = this.context.createMediaStreamSource(stream);
    this.source.connect(this.analyser);
    this.source.connect(this.monitor);
    if (this.capture) this.source.connect(this.capture);
    for (const track of stream.getAudioTracks()) track.addEventListener("ended", () => { if (this.stream === stream) this.onEnded(); });
    await this.context.resume();
  }

  /** The id of the microphone in use, as enumerateDevices names it. */
  get deviceId() {
    return this.stream?.getAudioTracks()[0]?.getSettings().deviceId;
  }

  /** The current level and peak of the last ~40 ms, in dBFS. */
  measure() {
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0, peak = 0;
    for (const sample of this.samples) {
      sum += sample * sample;
      const magnitude = Math.abs(sample);
      if (magnitude > peak) peak = magnitude;
    }
    return { level: toDbfs(Math.sqrt(sum / this.samples.length)), peak: toDbfs(peak), power: sum / this.samples.length };
  }

  /** Plays the microphone to the output at this volume (0 to 1); 0 turns it off. */
  setMonitor(volume: number) {
    this.monitor.gain.setTargetAtTime(volume, this.context.currentTime, 0.02);
  }

  /** Whether recording works in this browser. */
  canRecord() {
    return this.worklet;
  }

  /** Records until stopRecording, or recordSeconds, reporting the seconds recorded so far. */
  async record(onProgress: (seconds: number) => void, onDone: (recording: Recording) => void) {
    if (!(await this.worklet) || this.closed || !this.source) return false;
    this.stopPlayback();
    this.recorded = undefined;
    const rate = this.context.sampleRate;
    const limit = Math.round(rate * recordSeconds);
    const blocks: Float32Array[] = [];
    let length = 0;
    const capture = new AudioWorkletNode(this.context, "clemii-capture", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    this.capture = capture;
    const finish = () => {
      if (this.capture !== capture) return;
      this.capture = undefined;
      capture.port.onmessage = null;
      capture.disconnect();
      this.source?.disconnect(capture);
      const total = Math.min(length, limit);
      if (!total || this.closed) return;
      const buffer = this.context.createBuffer(1, total, rate);
      const channel = buffer.getChannelData(0);
      let offset = 0;
      for (const block of blocks) {
        const part = block.subarray(0, Math.min(block.length, total - offset));
        channel.set(part, offset);
        offset += part.length;
        if (offset >= total) break;
      }
      this.recorded = buffer;
      onDone({ seconds: total / rate });
    };
    capture.port.onmessage = (event: MessageEvent<Float32Array | "stopped">) => {
      if (event.data === "stopped") return finish();
      blocks.push(event.data);
      length += event.data.length;
      onProgress(Math.min(length, limit) / rate);
      if (length >= limit) { capture.port.postMessage("stop"); finish(); }
    };
    this.finishRecording = finish;
    this.source.connect(capture);
    capture.connect(this.sink);
    return true;
  }

  /** Ends a recording early; the worklet hands over its last samples first. */
  stopRecording() {
    const capture = this.capture, finish = this.finishRecording;
    if (!capture || !finish) return;
    capture.port.postMessage("stop");
    // Without an answer (a suspended audio thread), keep what has arrived.
    setTimeout(finish, 500);
  }

  /** Plays the last recording; resolves when it has finished or was stopped. */
  play(onEnd: () => void) {
    if (!this.recorded) return false;
    this.stopPlayback();
    void this.context.resume();
    const source = this.context.createBufferSource();
    source.buffer = this.recorded;
    source.connect(this.context.destination);
    source.onended = () => { if (this.playback === source) { this.playback = undefined; onEnd(); } };
    this.playback = source;
    source.start();
    return true;
  }

  stopPlayback() {
    const source = this.playback;
    if (!source) return;
    this.playback = undefined;
    source.onended = null;
    try { source.stop(); } catch { /* already ended */ }
    source.disconnect();
  }

  /** Releases the microphone and every audio resource; the recording is gone with them. */
  close() {
    if (this.closed) return;
    this.closed = true;
    this.stopPlayback();
    if (this.capture) { this.capture.port.onmessage = null; this.capture.disconnect(); this.capture = undefined; }
    this.detach();
    this.recorded = undefined;
    void this.context.close().catch(() => {});
  }

  private detach() {
    this.source?.disconnect();
    this.source = undefined;
    if (this.stream) stopTracks(this.stream);
    this.stream = undefined;
  }
}

function stopTracks(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}
