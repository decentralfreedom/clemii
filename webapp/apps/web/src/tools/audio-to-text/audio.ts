// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Audio for the speech model: 16 kHz mono, cut into chunks at pauses.

/** The model's sample rate. */
export const modelSampleRate = 16_000;

/**
 * Decodes a file the browser can play (audio, or the sound of a video) and
 * resamples it to 16 kHz: decodeAudioData decodes on the browser's own thread
 * and resamples to the context's rate. Returns each channel as its own copy,
 * ready to hand to the worker without another copy.
 */
export async function decodeFile(file: Blob): Promise<{ channels: Float32Array[]; seconds: number }> {
  const context = new OfflineAudioContext(1, 1, modelSampleRate);
  const buffer = await context.decodeAudioData(await file.arrayBuffer());
  const channels: Float32Array[] = [];
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = new Float32Array(buffer.length);
    buffer.copyFromChannel(samples, channel);
    channels.push(samples);
  }
  return { channels, seconds: buffer.duration };
}

/** The average of all channels, in place of the first when there is more than one. */
export function downmix(channels: Float32Array[]) {
  const [first, ...rest] = channels;
  if (!first) return new Float32Array();
  if (!rest.length) return first;
  const scale = 1 / channels.length;
  for (let index = 0; index < first.length; index++) {
    let sum = first[index]!;
    for (const channel of rest) sum += channel[index]!;
    first[index] = sum * scale;
  }
  return first;
}

/**
 * Chunks of at most maxSeconds, each ending at the quietest 20 ms in its last
 * searchSeconds, so a chunk rarely ends inside a word. Short chunks keep text
 * coming while a long file is still being written down.
 */
export function chunkSpeech(samples: Float32Array, rate = modelSampleRate, maxSeconds = 20, searchSeconds = 6): Array<[number, number]> {
  const frame = Math.round(rate / 50);
  const chunks: Array<[number, number]> = [];
  let start = 0;
  while (samples.length - start > maxSeconds * rate) {
    const from = start + (maxSeconds - searchSeconds) * rate;
    const to = start + maxSeconds * rate;
    let best = to, quietest = Infinity;
    for (let at = from; at + frame <= to; at += frame) {
      let energy = 0;
      for (let index = at; index < at + frame; index++) energy += samples[index]! * samples[index]!;
      if (energy < quietest) { quietest = energy; best = at + Math.round(frame / 2); }
    }
    chunks.push([start, best]);
    start = best;
  }
  if (samples.length - start > rate / 10 || !chunks.length) chunks.push([start, samples.length]);
  return chunks;
}

/**
 * A copy of a chunk raised to a steady level: quiet recordings lose words
 * otherwise. The gain is capped, so silence and hum are not blown up.
 */
export function normalizeLoudness(chunk: Float32Array, target = 0.1, maxGain = 30) {
  let sum = 0;
  for (let index = 0; index < chunk.length; index++) sum += chunk[index]! * chunk[index]!;
  const rms = Math.sqrt(sum / Math.max(1, chunk.length));
  const gain = rms > 0 ? Math.min(maxGain, target / rms) : 1;
  const out = new Float32Array(chunk.length);
  for (let index = 0; index < chunk.length; index++) out[index] = Math.max(-1, Math.min(1, chunk[index]! * gain));
  return out;
}
