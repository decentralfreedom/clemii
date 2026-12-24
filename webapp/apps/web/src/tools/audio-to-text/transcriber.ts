// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The audio-to-text tool's steps, apart from its look: get the model ready
// once, read the file, write it down chunk by chunk, and count every request
// the page and its worker make while that happens.
import { durationBucket, modelBytes, modelFiles, modelPartUrl } from "../../../shared/transcription";
import { modelOrigin } from "./model-origin";
import { decodeFile, modelSampleRate } from "./audio";
import type { Cue } from "./formats";
import { modelCacheName, type FromWorker, type ToWorker } from "./protocol";

export type Phase = "idle" | "confirm" | "preparing" | "analyzing" | "writing" | "done" | "error";
export type Failure = "decode" | "model" | "memory" | "too-large" | "unsupported";

export type TranscriberState = {
  phase: Phase;
  fileName?: string;
  /** Bytes of the one-time download, while it runs. */
  download?: { loaded: number; total: number };
  /** True when the model came from this browser's cache. */
  fromCache?: boolean;
  chunks?: { done: number; total: number };
  cues: Cue[];
  seconds?: number;
  /** Requests the page and its worker started while transcribing. */
  requests?: number;
  failure?: Failure;
  /** Set when a person stopped the last run. */
  stopped?: boolean;
};

/** Files larger than this are refused before they are read: the browser would have to hold all of it. */
export const maxFileBytes = 2 * 1024 ** 3;

/** CPU threads for the model: all but two, so the computer stays usable. */
export function threadCount() {
  return Math.max(1, (navigator.hardwareConcurrency || 4) - 2);
}

/** Whether every part of the model is in this browser's cache already. */
export async function modelIsCached() {
  try {
    if (!(await caches.has(modelCacheName))) return false;
    const cache = await caches.open(modelCacheName);
    for (const file of modelFiles) {
      for (let index = 0; index < file.parts.length; index++) {
        if (!(await cache.match(modelPartUrl(modelOrigin, file, index)))) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Tells this site's server that a transcription started or completed: page, length bucket and model only. */
async function report(step: "started" | "completed", seconds: number) {
  const query = new URLSearchParams({ page: location.pathname, step, duration: durationBucket(seconds) });
  try {
    await fetch(`/events/transcription?${query}`, { method: "POST", keepalive: true });
  } catch {
    // Counting never stands in the way of the transcript.
  }
}

export class Transcriber {
  state: TranscriberState = { phase: "idle", cues: [] };
  private worker?: Worker;
  private ready = false;
  private run = 0;
  private pending?: Blob & { name?: string };
  private listeners = new Set<() => void>();

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private set(patch: Partial<TranscriberState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  /** A person added a file: ask before the one-time download, or start at once. */
  async choose(file: File) {
    const run = ++this.run;
    if (file.size > maxFileBytes) return this.set({ phase: "error", failure: "too-large", fileName: file.name, cues: [], stopped: false });
    if (typeof OfflineAudioContext === "undefined" || typeof Worker === "undefined" || typeof WebAssembly === "undefined") {
      return this.set({ phase: "error", failure: "unsupported", fileName: file.name, cues: [], stopped: false });
    }
    this.pending = file;
    this.set({ phase: this.ready ? "analyzing" : "preparing", fileName: file.name, cues: [], requests: undefined, failure: undefined, stopped: false, download: undefined, chunks: undefined });
    if (!this.ready && !(await modelIsCached())) {
      if (run === this.run) this.set({ phase: "confirm" });
      return;
    }
    if (run === this.run) await this.transcribe(run, file);
  }

  /** The person agreed to the one-time download. */
  async confirm() {
    if (this.state.phase !== "confirm" || !this.pending) return;
    await this.transcribe(this.run, this.pending);
  }

  /** Stops whatever runs now. The worker is closed, so its work ends at once. */
  cancel() {
    this.run++;
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = false;
    this.pending = undefined;
    this.set({ phase: "idle", download: undefined, chunks: undefined, stopped: true });
  }

  reset() {
    this.run++;
    this.pending = undefined;
    this.set({ phase: "idle", cues: [], fileName: undefined, requests: undefined, failure: undefined, stopped: false, seconds: undefined });
  }

  private startWorker() {
    this.worker = new Worker(new URL("./transcribe.worker.ts", import.meta.url), { type: "module", name: "clemii-transcriber" });
    return this.worker;
  }

  private send(message: ToWorker, transfer: Transferable[] = []) {
    this.worker!.postMessage(message, transfer);
  }

  /** Waits for the worker's messages until one of the given types arrives. */
  private until(run: number, done: FromWorker["type"], onMessage: (message: FromWorker) => void) {
    return new Promise<FromWorker>((resolve, reject) => {
      const worker = this.worker!;
      const handle = (event: MessageEvent<FromWorker>) => {
        if (run !== this.run) { worker.removeEventListener("message", handle); reject(new Error("stopped")); return; }
        const message = event.data;
        if (message.type === "error") { worker.removeEventListener("message", handle); reject(new Error(message.reason)); return; }
        onMessage(message);
        if (message.type === done) { worker.removeEventListener("message", handle); resolve(message); }
      };
      worker.addEventListener("message", handle);
      worker.addEventListener("error", () => reject(new Error("worker")), { once: true });
    });
  }

  private async transcribe(run: number, file: Blob) {
    try {
      if (!this.ready) {
        const fromCache = await modelIsCached();
        this.set({ phase: "preparing", fromCache, download: fromCache ? undefined : { loaded: 0, total: modelBytes } });
        if (!this.worker) this.startWorker();
        const prepared = this.until(run, "ready", (message) => {
          if (message.type === "download" && !fromCache) this.set({ download: { loaded: message.loaded, total: message.total } });
        });
        this.send({ type: "prepare", threads: threadCount(), modelOrigin });
        await prepared;
        if (!fromCache) navigator.storage?.persist?.().catch(() => undefined);
        this.ready = true;
      } else {
        // The model is in memory already: nothing is downloaded for this run.
        this.set({ fromCache: true });
      }
      if (run !== this.run) return;
      this.set({ phase: "analyzing", download: undefined });
      const { channels, seconds } = await decodeFile(file).catch((error: unknown) => {
        throw new Error(error instanceof RangeError ? "memory" : "decode");
      });
      if (run !== this.run) return;
      await report("started", seconds);
      if (run !== this.run) return;
      // From here until the transcript is done, every request the page starts is counted.
      const windowStart = performance.timeOrigin + performance.now();
      const seen: PerformanceEntry[] = [];
      const observer = typeof PerformanceObserver !== "undefined" ? new PerformanceObserver((list) => seen.push(...list.getEntries())) : undefined;
      observer?.observe({ type: "resource" });
      this.set({ phase: "writing", seconds, chunks: { done: 0, total: 1 } });
      const finished = this.until(run, "done", (message) => {
        if (message.type === "chunks") this.set({ chunks: { done: 0, total: message.total } });
        if (message.type === "chunk") this.set({ cues: [...this.state.cues, ...message.cues], chunks: { done: message.index + 1, total: message.total } });
      });
      this.send({ type: "transcribe", channels, sampleRate: modelSampleRate, windowStart }, channels.map((channel) => channel.buffer));
      const done = await finished as Extract<FromWorker, { type: "done" }>;
      observer?.takeRecords().forEach((entry) => seen.push(entry));
      observer?.disconnect();
      const pageRequests = seen.filter((entry) => performance.timeOrigin + entry.startTime >= windowStart).length;
      this.pending = undefined;
      this.set({ phase: "done", requests: pageRequests + done.requests });
      void report("completed", seconds);
    } catch (error) {
      if (run !== this.run) return;
      const reason = error instanceof Error ? error.message : String(error);
      const failure: Failure = reason === "decode" ? "decode" : reason === "memory" || /memory|allocation/i.test(reason) ? "memory" : "model";
      if (failure !== "decode") { this.worker?.terminate(); this.worker = undefined; this.ready = false; }
      this.set({ phase: "error", failure, download: undefined });
    }
  }
}
