// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The audio-to-text tool's worker: it downloads the speech model once (or reads
// it from this browser's cache), runs it with ONNX Runtime's WebAssembly build,
// and turns audio into timed text, chunk by chunk. Nothing here touches the
// network while it transcribes; it counts its own requests to prove it.
import type { InferenceSession } from "onnxruntime-web";
import { ParakeetModel } from "parakeet.js/parakeet";
import { JsPreprocessor } from "parakeet.js/mel";
import { modelFiles, modelPartRange, modelPartUrl, transcriptionModel, type ModelFile } from "../../../shared/transcription";
import { chunkSpeech, downmix, normalizeLoudness } from "./audio";
import { cueWords, type Word } from "./formats";
import { modelCacheName, type FromWorker, type ToWorker } from "./protocol";

const post = (message: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(message, transfer);

// Enough room to see every request this worker ever makes (21 model parts and the runtime).
performance.setResourceTimingBufferSize?.(1000);

let model: ParakeetModel | undefined;
let preparing: Promise<void> | undefined;

async function sha256(bytes: Uint8Array) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * One file, part by part: from the cache when it is there and intact, otherwise from the
 * model origin. The request is a CORS request without credentials; the origin allows
 * clemii.com, which is what Cross-Origin-Embedder-Policy needs to let the bytes in.
 */
async function readFile(origin: string, file: ModelFile, cache: Cache | undefined, progress: (bytes: number) => void) {
  const whole = new Uint8Array(file.size);
  for (let index = 0; index < file.parts.length; index++) {
    const path = modelPartUrl(origin, file, index);
    const { start, end } = modelPartRange(file, index);
    const cached = await cache?.match(path);
    if (cached) {
      const bytes = new Uint8Array(await cached.arrayBuffer());
      if (bytes.byteLength === end - start && await sha256(bytes) === file.parts[index]) {
        whole.set(bytes, start);
        progress(bytes.byteLength);
        continue;
      }
      await cache?.delete(path);
    }
    const response = await fetch(path, { mode: "cors", credentials: "omit" });
    if (!response.ok || !response.body) throw new Error(`model:${response.status}`);
    const reader = response.body.getReader();
    let offset = start;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > end) throw new Error("model:size");
      whole.set(value, offset);
      offset += value.byteLength;
      progress(value.byteLength);
    }
    const bytes = whole.subarray(start, end);
    if (offset !== end || await sha256(bytes) !== file.parts[index]) throw new Error("model:checksum");
    // A copy of only this part: the cache keeps it for the next visit.
    await cache?.put(path, new Response(bytes.slice(), { headers: { "content-type": "application/octet-stream" } })).catch(() => undefined);
  }
  return whole;
}

/** The vocabulary file's lines, "<token> <id>", as the model's tokens by id. */
function tokenizerFrom(text: string) {
  const tokens: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [token, id] = line.split(/\s+/);
    if (token && id && /^\d+$/.test(id)) tokens[Number(id)] = token;
  }
  const blankId = tokens.indexOf("<blk>");
  return {
    id2token: tokens,
    blankToken: "<blk>",
    blankId,
    // The model's words are built from id2token; decode only joins pieces for its utterance text.
    decode: (ids: number[]) => ids.filter((id) => id !== blankId).map((id) => tokens[id] ?? "").join("").replace(/▁/g, " ").replace(/\s+/g, " ").trim(),
  };
}

async function prepare(threads: number, origin: string) {
  let cache: Cache | undefined;
  try { cache = await caches.open(modelCacheName); } catch { cache = undefined; }
  const total = modelFiles.reduce((sum, file) => sum + file.size, 0);
  let loaded = 0;
  let lastReport = 0;
  const progress = (bytes: number) => {
    loaded += bytes;
    const now = performance.now();
    if (now - lastReport > 120 || loaded === total) { lastReport = now; post({ type: "download", loaded, total }); }
  };
  const ort = await import("onnxruntime-web/wasm");
  ort.env.wasm.numThreads = self.crossOriginIsolated ? threads : 1;
  ort.env.logLevel = "error";
  const [encoderBytes, decoderBytes, vocabulary] = [
    await readFile(origin, transcriptionModel.files.encoder, cache, progress),
    await readFile(origin, transcriptionModel.files.decoder, cache, progress),
    new TextDecoder().decode(await readFile(origin, transcriptionModel.files.vocabulary, cache, progress)),
  ];
  post({ type: "loading" });
  const options: InferenceSession.SessionOptions = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
  const encoderSession = await ort.InferenceSession.create(encoderBytes, options);
  const joinerSession = await ort.InferenceSession.create(decoderBytes, options);
  // The package's types leave out the constructor that its own fromUrls() uses; we build
  // the sessions from verified bytes instead of letting it fetch URLs.
  const Model = ParakeetModel as unknown as new (options: Record<string, unknown>) => ParakeetModel;
  model = new Model({
    tokenizer: tokenizerFrom(vocabulary), encoderSession, joinerSession,
    preprocessor: new JsPreprocessor({ nMels: 128 }), ort, subsampling: 8, windowStride: 0.01, nMels: 128,
  });
  post({ type: "ready", threads: ort.env.wasm.numThreads as number });
}

/** Requests this worker started since a moment, read from its own resource timing. */
function requestsSince(epochMs: number) {
  return performance.getEntriesByType("resource").filter((entry) => performance.timeOrigin + entry.startTime >= epochMs).length;
}

async function transcribe(channels: Float32Array[], sampleRate: number, windowStart: number) {
  if (!model) throw new Error("model:not-ready");
  const samples = downmix(channels);
  const chunks = chunkSpeech(samples, sampleRate);
  post({ type: "chunks", total: chunks.length });
  for (let index = 0; index < chunks.length; index++) {
    const [start, end] = chunks[index]!;
    const audio = normalizeLoudness(samples.subarray(start, end));
    const result = await model.transcribe(audio, sampleRate, { returnTimestamps: true, enableProfiling: false, timeOffset: start / sampleRate });
    const words: Word[] = (result.words ?? []).map((word: { text: string; start_time: number; end_time: number }) => ({ text: word.text, start: word.start_time, end: word.end_time }));
    post({ type: "chunk", index, total: chunks.length, cues: cueWords(words) });
  }
  post({ type: "done", requests: requestsSince(windowStart) });
}

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  try {
    if (message.type === "prepare") {
      preparing ??= prepare(message.threads, message.modelOrigin);
      await preparing;
    } else if (message.type === "transcribe") {
      await transcribe(message.channels, message.sampleRate, message.windowStart);
    }
  } catch (error) {
    preparing = undefined;
    post({ type: "error", reason: error instanceof Error ? error.message : String(error) });
  }
};
