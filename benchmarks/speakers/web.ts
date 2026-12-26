// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Who speaks when, the way the audio-to-text page finds out: the speech service, 20 seconds at a
// time, and the page's own grouping. Writes one RTTM per meeting.
import { mkdir } from "node:fs/promises";
import { groupVoices, hearVoices, type PieceVoice } from "../../webapp/apps/web/src/tools/audio-to-text/voices";

const [data, split, out] = process.argv.slice(2), service = process.env.CLEMII_SPEECH_URL ?? "http://127.0.0.1:4175";
if (!data || !split || !out) throw new Error("usage: bun web.ts <data> <dev|test> <output folder>");
const rate = 16_000;

async function find(samples: Float32Array): Promise<PieceVoice[]> {
  const body = Int16Array.from(samples, (value) => Math.max(-32768, Math.min(32767, Math.round(value * 32768))));
  for (;;) {
    const response = await fetch(`${service}/voices`, { method: "POST", body });
    if (response.ok) return ((await response.json()) as { voices: PieceVoice[] }).voices;
    if (response.status !== 503) throw new Error(`The speech service answered ${response.status}`);
    await Bun.sleep(100);
  }
}

await mkdir(out, { recursive: true });
const began = performance.now();
let seconds = 0;
for (const meeting of (await Bun.file(`${data}/setup/lists/${split}.meetings.txt`).text()).split("\n").filter(Boolean)) {
  const file = Buffer.from(await Bun.file(`${data}/wav/${meeting}.wav`).arrayBuffer());
  if (file.readUInt32LE(24) !== rate || file.readUInt16LE(22) !== 1 || file.readUInt16LE(34) !== 16) throw new Error(`${meeting} is not 16 kHz mono`);
  const from = file.indexOf("data") + 8, samples = new Float32Array((file.length - from) >> 1);
  for (let index = 0; index < samples.length; index++) samples[index] = file.readInt16LE(from + index * 2) / 32768;
  // Kept beside the result: the grouping can then be changed without asking the service again.
  const cache = Bun.file(`${data}/voices/${meeting}.json`);
  const voices = await cache.exists() ? await cache.json() : await hearVoices(samples, find, new AbortController().signal);
  if (!await cache.exists()) await Bun.write(cache, JSON.stringify(voices));
  const people = groupVoices(voices);
  const lines = (voices as Array<{ turns: Array<[number, number]> }>).flatMap((voice, index) => people[index]! < 0 ? [] :
    voice.turns.map(([start, end]) => `SPEAKER ${meeting} 1 ${start.toFixed(3)} ${(end - start).toFixed(3)} <NA> <NA> person${people[index]} <NA> <NA>`));
  await Bun.write(`${out}/${meeting}.rttm`, `${lines.join("\n")}\n`);
  seconds += samples.length / rate;
}
console.log(`${split}: ${Math.round(seconds / 60)} minutes of sound in ${Math.round((performance.now() - began) / 1000)} s`);
