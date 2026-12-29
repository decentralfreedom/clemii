// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The microphone test's audio, all in the browser with the Web Audio API: no speech model, no
// upload, no storage. The microphone feeds a level analyser, an optional monitor to the speakers
// or headphones (live or delayed), and while recording a capture worklet whose samples stay in
// this tab's memory. Playback is an AudioBufferSourceNode, not an <audio> element: the site's
// Content-Security-Policy allows no blob: media (media-src falls back to default-src 'self').
// Only the download uses a blob: link, which is a navigation the policy does not govern; the WAV
// is encoded here from the captured samples and becomes a file only when the visitor saves it.
// no-inline: a small file would otherwise become a data: URL, which the policy refuses for scripts.
import { channelMix } from "./capture-settling";
import captureWorklet from "./capture-worklet.js?url&no-inline";

export type MicFailure = "denied" | "no-device" | "busy" | "ended" | "insecure" | "unsupported";

export { floorDb } from "./instrument";
/** Recordings stop by themselves after this long. */
export const recordSeconds = 10;

/** Decibels relative to full scale of an amplitude (0 to 1), never below -100. */
export const toDbfs = (amplitude: number) => Math.max(-100, 20 * Math.log10(Math.max(amplitude, 1e-5)));

export type LevelHint = "quiet" | "good" | "loud";
/** What a recent peak says about the level: speech should peak between -40 (quietPeakDb) and -1 dBFS. */
export function levelHint(recentPeakDb: number): LevelHint {
  if (recentPeakDb >= clipDb) return "loud";
  return recentPeakDb < quietPeakDb ? "quiet" : "good";
}

export type NoiseVerdict = "quiet" | "ok" | "loud";
export const noiseVerdict = (db: number): NoiseVerdict => db < -60 ? "quiet" : db <= noiseFloorMaxDb ? "ok" : "loud";

// Dictation readiness. Speech recognition copes with a wide range of levels, but three things
// reliably cost accuracy: a voice too quiet to stand out, a room loud enough to compete with it,
// and clipping, which cuts off the waveform and smears consonants. The check listens to the
// visitor speaking and judges those three from the same measurements the meter shows.

/** Seconds of speech the check listens to before its verdict: a few sentences. */
export const readinessSpeechSeconds = 10;
/** Without enough speech the check gives its verdict anyway after this long, so a silent or very quiet microphone still hears "Too quiet". */
export const readinessMaxSeconds = 20;
/** Below this many seconds of speech in the whole window, the microphone barely picked the voice up. */
export const readinessMinSpeechSeconds = 3;
/** A frame counts as speech above this level (dBFS), well over the hiss of any working microphone. */
export const speechGateDb = -50;
/** Or this far above the running noise floor, for microphones that are quiet but clean. */
export const speechOverFloorDb = 10;
/**
 * Speech peaks (95th percentile) below -40 dBFS mean the microphone barely picks the voice up. Not
 * the ideal (-20 to -10 dBFS), only the line for a warning: a normal voice at a MacBook with half
 * the input volume peaks around -30, a few dB apart from browser to browser. Whether a voice above
 * the line stands out enough is for the distance to the room to say (minSnrDb).
 */
export const quietPeakDb = -40;
/** A sample at or above -1 dBFS is treated as clipped: converters and browsers start to square the wave there. */
export const clipDb = -1;
/** More than 1 % of speech frames clipped is audible distortion, not a single loud plosive. */
export const clipShareMax = 0.01;
/** A noise floor above -45 dBFS is audible under speech and the same line the noise reading draws. */
export const noiseFloorMaxDb = -45;
/** Speech should sit at least 15 dB above the room; less and recognisers start to mistake noise for words. */
export const minSnrDb = 15;

export type ReadinessVerdict = "ready" | "quiet" | "noise" | "clipping";
export type ReadinessResult = {
  verdict: ReadinessVerdict;
  /** 95th percentile of the peaks while speaking, dBFS. */
  speechPeak: number;
  /** Median level while speaking, dBFS. */
  speechLevel: number;
  /** 10th percentile of every frame's level, the room between words, dBFS. */
  noiseFloor: number;
  /** speechLevel minus noiseFloor, dB. */
  snr: number;
  /** Share of speech frames that clipped, 0 to 1. */
  clipShare: number;
  speechSeconds: number;
};

const percentile = (values: number[], share: number) => {
  if (!values.length) return -100;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(share * (sorted.length - 1))))]!;
};

/** The verdict from frames of level and peak; the order is what to fix first. */
export function judgeReadiness(frames: Array<{ level: number; peak: number; speech: boolean }>, speechSeconds: number): ReadinessResult {
  const speech = frames.filter((frame) => frame.speech);
  const speechPeak = percentile(speech.map((frame) => frame.peak), 0.95);
  const speechLevel = percentile(speech.map((frame) => frame.level), 0.5);
  const noiseFloor = percentile(frames.map((frame) => frame.level), 0.1);
  const clipShare = speech.length ? speech.filter((frame) => frame.peak >= clipDb).length / speech.length : 0;
  const snr = speech.length ? speechLevel - noiseFloor : 0;
  const verdict: ReadinessVerdict = clipShare > clipShareMax ? "clipping"
    : speechSeconds < readinessMinSpeechSeconds || speechPeak < quietPeakDb ? "quiet"
    : noiseFloor > noiseFloorMaxDb || snr < minSnrDb ? "noise"
    : "ready";
  return { verdict, speechPeak, speechLevel, noiseFloor, snr, clipShare, speechSeconds };
}

/** Collects frames while the test runs and decides when it has heard enough. */
export class ReadinessCheck {
  private frames: Array<{ level: number; peak: number; speech: boolean }> = [];
  private floor: number | undefined;
  speechSeconds = 0;
  elapsed = 0;
  /** Set once the verdict is in; later frames are ignored. */
  done = false;

  /** Adds one frame that lasted `seconds`; returns the result once, when the check completes. */
  add(level: number, peak: number, seconds: number): ReadinessResult | undefined {
    if (this.done) return undefined;
    // Minimum statistics: the floor follows quiet frames at once and rises slowly (3 dB/s) otherwise.
    this.floor = this.floor === undefined || level < this.floor ? level : this.floor + 3 * seconds;
    const speech = level >= speechGateDb || level >= this.floor + speechOverFloorDb;
    this.frames.push({ level, peak, speech });
    this.elapsed += seconds;
    if (speech) this.speechSeconds += seconds;
    if (this.speechSeconds < readinessSpeechSeconds && this.elapsed < readinessMaxSeconds) return undefined;
    this.done = true;
    return judgeReadiness(this.frames, this.speechSeconds);
  }
}

/** A 16-bit PCM WAV file of mono samples (-1 to 1), as browsers and every audio app read it. */
export function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return buffer;
}

/** The browser's audio processing; the test turns all three off so the readings show the raw microphone. */
export type Processing = { echoCancellation: boolean; noiseSuppression: boolean; autoGainControl: boolean };
export const rawProcessing: Processing = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
/** The longest Hear yourself delay, in seconds. */
export const maxMonitorDelay = 2;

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

export type Recording = { seconds: number; buffer: AudioBuffer };

export class MicEngine {
  readonly context: AudioContext;
  private readonly analyser: AnalyserNode;
  /** The microphone in mono, for the meter, Hear yourself and recordings alike. */
  private readonly mono: GainNode;
  private readonly split: ChannelSplitterNode;
  private readonly channels: Array<{ analyser: AnalyserNode; gain: GainNode; loudest: number }>;
  private readonly mix = [1, 0];
  private readonly monitor: GainNode;
  private readonly delay: DelayNode;
  /** A silent path to the output, so browsers keep pulling the capture worklet. */
  private readonly sink: GainNode;
  private readonly samples: Float32Array<ArrayBuffer>;
  private readonly worklet: Promise<boolean>;
  private stream: MediaStream | undefined;
  private source: MediaStreamAudioSourceNode | undefined;
  private capture: AudioWorkletNode | undefined;
  private finishRecording: (() => void) | undefined;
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
    // Never the browser's own downmix: Safari hands over a Mac's built-in microphone as stereo with
    // an empty right channel, and averaging the two would halve the voice (6 dB too quiet).
    this.mono = this.context.createGain();
    this.split = this.context.createChannelSplitter(2);
    this.channels = [0, 1].map((index) => {
      const analyser = this.context.createAnalyser(), gain = this.context.createGain();
      analyser.fftSize = this.analyser.fftSize;
      gain.gain.value = this.mix[index]!;
      this.split.connect(analyser, index);
      this.split.connect(gain, index);
      gain.connect(this.mono);
      return { analyser, gain, loudest: 0 };
    });
    this.mono.connect(this.analyser);
    this.monitor = this.context.createGain();
    this.monitor.gain.value = 0;
    this.monitor.connect(this.context.destination);
    // createDelay's ceiling defaults to 1 s; the longest choice is 2 s.
    this.delay = this.context.createDelay(maxMonitorDelay + 0.5);
    this.delay.delayTime.value = 0;
    this.mono.connect(this.delay);
    this.delay.connect(this.monitor);
    this.sink = this.context.createGain();
    this.sink.gain.value = 0;
    this.sink.connect(this.context.destination);
    this.worklet = this.context.audioWorklet
      ? this.context.audioWorklet.addModule(captureWorklet).then(() => true, () => false)
      : Promise.resolve(false);
  }

  /** The processing last asked for; browsers may apply something else (see settings()). */
  processing: Processing = rawProcessing;

  /**
   * Opens a microphone (the system default without an id), replacing the current one. A new
   * getUserMedia call, not applyConstraints: Chromium often ignores processing changes on a live track.
   */
  async open(deviceId?: string, processing: Processing = this.processing) {
    // By default the raw signal: noise suppression and automatic gain would hide a quiet or noisy microphone.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), ...processing },
    });
    this.processing = processing;
    if (this.closed) { stopTracks(stream); return; }
    this.detach();
    this.stream = stream;
    this.source = this.context.createMediaStreamSource(stream);
    for (const channel of this.channels) channel.loudest = 0;
    this.source.connect(this.split);
    for (const track of stream.getAudioTracks()) track.addEventListener("ended", () => { if (this.stream === stream) this.onEnded(); });
    await this.context.resume();
  }

  /** The id of the microphone in use, as enumerateDevices names it. */
  get deviceId() {
    return this.stream?.getAudioTracks()[0]?.getSettings().deviceId;
  }

  /** What the browser actually applied to the microphone, which can differ from what was asked. */
  settings(): MediaTrackSettings & { label?: string } {
    const track = this.stream?.getAudioTracks()[0];
    return track ? { ...track.getSettings(), label: track.label } : {};
  }

  /** The current level and peak of the last ~40 ms, in dBFS. */
  measure() {
    for (const channel of this.channels) {
      channel.analyser.getFloatTimeDomainData(this.samples);
      channel.loudest *= 0.99;
      for (const sample of this.samples) channel.loudest = Math.max(channel.loudest, Math.abs(sample));
    }
    channelMix(this.channels[0]!.loudest, this.channels[1]!.loudest).forEach((share, index) => {
      if (this.mix[index] === share) return;
      this.mix[index] = share;
      this.channels[index]!.gain.gain.setTargetAtTime(share, this.context.currentTime, 0.02);
    });
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0, peak = 0;
    for (const sample of this.samples) {
      sum += sample * sample;
      const magnitude = Math.abs(sample);
      if (magnitude > peak) peak = magnitude;
    }
    return { level: toDbfs(Math.sqrt(sum / this.samples.length)), peak: toDbfs(peak), power: sum / this.samples.length };
  }

  /** Plays the microphone to the output after `delay` seconds (0 is live); undefined turns it off. */
  setMonitor(delay: number | undefined) {
    const now = this.context.currentTime;
    this.monitor.gain.setTargetAtTime(delay === undefined ? 0 : 1, now, 0.02);
    // A new delay starts from silence instead of replaying what the old one held.
    if (delay !== undefined && this.delay.delayTime.value !== delay) this.delay.delayTime.setValueAtTime(Math.min(delay, maxMonitorDelay), now);
  }

  /** Whether recording works in this browser. */
  canRecord() {
    return this.worklet;
  }

  /** Records until stopRecording, or `seconds`, reporting the seconds recorded so far and, with onBlock, each block of samples as it comes. */
  async record(onProgress: (seconds: number) => void, onDone: (recording: Recording) => void, seconds = recordSeconds, onBlock?: (block: Float32Array) => void) {
    if (!(await this.worklet) || this.closed || !this.source) return false;
    this.stopPlayback();
    const rate = this.context.sampleRate;
    const limit = Math.round(rate * seconds);
    const blocks: Float32Array[] = [];
    let length = 0;
    const capture = new AudioWorkletNode(this.context, "clemii-capture", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    this.capture = capture;
    const finish = () => {
      if (this.capture !== capture) return;
      this.capture = undefined;
      capture.port.onmessage = null;
      capture.disconnect();
      this.mono.disconnect(capture);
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
      onDone({ seconds: total / rate, buffer });
    };
    capture.port.onmessage = (event: MessageEvent<Float32Array | "stopped">) => {
      if (event.data === "stopped") return finish();
      blocks.push(event.data);
      length += event.data.length;
      onBlock?.(event.data);
      onProgress(Math.min(length, limit) / rate);
      if (length >= limit) { capture.port.postMessage("stop"); finish(); }
    };
    this.finishRecording = finish;
    this.mono.connect(capture);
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

  /** Plays a recording from memory; onEnd follows when it has finished, not when it was stopped. */
  play(buffer: AudioBuffer, onEnd: () => void) {
    if (this.closed) return false;
    this.stopPlayback();
    void this.context.resume();
    const source = this.context.createBufferSource();
    source.buffer = buffer;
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

  /** Releases the microphone and every audio resource. */
  close() {
    if (this.closed) return;
    this.closed = true;
    this.stopPlayback();
    if (this.capture) { this.capture.port.onmessage = null; this.capture.disconnect(); this.capture = undefined; }
    this.detach();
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
