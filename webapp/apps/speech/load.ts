// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// How long people wait for their words when several speak at once, with the page's own code:
//   bun load.ts <folder with 16 kHz mono WAV files> <people> <seconds> [file minutes]
// CLEMII_SPEECH_URL names the service. Run it against a service nobody else is using.
import { readdir } from "node:fs/promises";
import type { Word } from "../web/src/tools/audio-to-text/formats";
import { LiveSession, ServiceBusy, type Recognize } from "../web/src/tools/audio-to-text/live-session";

const [folder, people, seconds, minutes = "0"] = process.argv.slice(2), service = process.env.CLEMII_SPEECH_URL ?? "http://127.0.0.1:4175";
if (!folder || !people || !seconds) throw new Error("usage: bun load.ts <folder> <people> <seconds> [file minutes]");
const rate = 16_000, files = (await readdir(folder)).filter((name) => name.endsWith(".wav")).sort();
let asked = 0, refused = 0;
const via = (path: string): Recognize => async (samples, signal) => {
  asked++;
  const body = Int16Array.from(samples, (value) => Math.round(Math.max(-1, Math.min(1, value)) * 32767));
  const response = await fetch(`${service}${path}`, { method: "POST", body, signal });
  if (response.status === 503) { refused++; throw new ServiceBusy(); }
  return (await response.json() as { words: Word[] }).words;
};
async function sound(index: number, from: number, length: number) {
  const bytes = await Bun.file(`${folder}/${files[index % files.length]}`).slice(44 + from * rate * 2, 44 + (from + length) * rate * 2).arrayBuffer();
  return Float32Array.from(new Int16Array(bytes), (value) => value / 32768);
}

const waits: number[] = [], length = Number(seconds), began = performance.now();
const speak = async (index: number) => {
  const samples = await sound(index, 120, length);
  // Not everybody starts in the same moment.
  await Bun.sleep(index * 370);
  const start = performance.now();
  let seen = 0;
  const session = new LiveSession(via("/transcribe"), { onText: ({ settled, open }) => {
    const now = (performance.now() - start) / 1000, words = [...settled, ...open], last = words.at(-1)?.end ?? 0;
    for (const word of words) if (word.end > seen) waits.push(now - word.end);
    seen = Math.max(seen, last);
  } });
  for (let at = 0; at < samples.length; at += rate / 10) {
    await Bun.sleep(Math.max(0, at / rate * 1000 - (performance.now() - start)));
    session.add(samples.subarray(at, at + rate / 10));
  }
  session.end();
  await session.done;
  return (performance.now() - start) / 1000 - length;
};
const upload = async () => {
  const samples = await sound(9, 60, Number(minutes) * 60), start = performance.now();
  const session = new LiveSession(via("/transcribe-file"), { onText: () => {} }, 600);
  session.add(samples);
  session.end();
  await session.done;
  return (performance.now() - start) / 1000;
};
const [file, ...ends] = await Promise.all([Number(minutes) ? upload() : 0, ...Array.from({ length: Number(people) }, (_, index) => speak(index))]);
waits.sort((a, b) => a - b);
const at = (share: number) => waits[Math.floor(waits.length * share)]?.toFixed(1) ?? "-";
console.log(`${people} speaking, ${minutes} min file: words after ${at(0.5)} s (median), ${at(0.95)} s (95%); last words ${Math.max(0, ...ends).toFixed(1)} s after stop; file ${file.toFixed(0)} s; ${refused} of ${asked} refused; ${((performance.now() - began) / 1000).toFixed(0)} s`);
