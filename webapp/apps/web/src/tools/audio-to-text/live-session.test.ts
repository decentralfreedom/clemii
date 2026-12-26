// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { LiveSession, ServiceBusy, settlePoint, steadyLevel, type LiveText } from "./live-session";
import { Resampler } from "./resampler";

const rate = 16_000;
/** Speech stands as a 200 Hz tone, a pause as near silence. */
function sound(...parts: Array<["voice" | "pause", number, number?]>) {
  const out: number[] = [];
  for (const [kind, seconds, level = 0.2] of parts) {
    for (let index = 0; index < seconds * rate; index++) out.push(kind === "voice" ? level * Math.sin(index * 2 * Math.PI * 200 / rate) : 0.00005 * Math.sin(index));
  }
  return new Float32Array(out);
}
const rms = (samples: Float32Array) => Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
/** One word per second of a piece, named after its place in the whole recording. */
const texts: LiveText[] = [];

describe("a piece of live speech", () => {
  test("stays open while somebody speaks, and is settled in a pause with sound after it", () => {
    expect(settlePoint(sound(["voice", 4]), 12)).toBeUndefined();
    expect(settlePoint(sound(["voice", 4], ["pause", 0.5], ["voice", 0.3]), 12)).toBeUndefined();
    expect(settlePoint(sound(["voice", 4], ["pause", 0.5], ["voice", 1]), 12)).toBeCloseTo(4.25, 1);
  });
  test("is settled when the speaker rests", () => {
    expect(settlePoint(sound(["voice", 1.5], ["pause", 0.9]), 12)).toBeCloseTo(1.9, 1);
  });
  test("is cut at its quietest place when nobody pauses", () => {
    const cut = settlePoint(sound(["voice", 8], ["voice", 0.12, 0.02], ["voice", 3.88]), 12)!;
    expect(cut).toBeGreaterThan(7.95);
    expect(cut).toBeLessThan(8.2);
  });
});

test("steadyLevel raises only the quiet part, and leaves silence silent", () => {
  const levelled = steadyLevel(sound(["voice", 4, 0.02], ["voice", 4, 0.2]));
  const early = rms(levelled.subarray(0, 3 * rate)), late = rms(levelled.subarray(5 * rate));
  expect(early / late).toBeGreaterThan(0.8);
  expect(early / late).toBeLessThan(1.2);
  expect(rms(steadyLevel(sound(["pause", 2])))).toBeLessThan(0.001);
});

describe("LiveSession", () => {
  test("shows words while the sound still comes, never changes settled ones, and ends with all of them", async () => {
    let sent = 0;
    texts.length = 0;
    const session = new LiveSession(async (piece) => {
      sent++;
      // The last word of a piece is unsure: it reads differently each time.
      const count = Math.floor(piece.length / rate);
      return Array.from({ length: count }, (_, index) => ({ text: index === count - 1 ? `unsure${sent}` : "sure", start: index, end: index + 0.5 }));
    }, { onText: (text) => texts.push(text) });
    for (let second = 0; second < 9; second++) {
      session.add(second === 5 ? sound(["pause", 1]) : sound(["voice", 1]));
      await Bun.sleep(1);
    }
    expect(texts.length).toBeGreaterThan(3);
    session.end();
    const words = await session.done;
    for (let index = 1; index < texts.length; index++) {
      const before = texts[index - 1]!.settled;
      expect(texts[index]!.settled.slice(0, before.length)).toEqual(before);
    }
    expect(texts.at(-1)).toEqual({ settled: words, open: [] });
    expect(words.map((word) => word.start)).toEqual([...words.map((word) => word.start)].sort((a, b) => a - b));
  });

  test("keeps the sound while the service is busy and catches up", async () => {
    let refuse = true, longest = 0;
    const waiting: boolean[] = [];
    const session = new LiveSession(async (piece) => {
      if (refuse) throw new ServiceBusy();
      longest = Math.max(longest, piece.length / rate);
      return [{ text: "word", start: 0, end: 1 }];
    }, { onText: () => {}, onWaiting: (value) => waiting.push(value) });
    session.add(sound(["voice", 5]));
    await Bun.sleep(10);
    session.add(sound(["voice", 5]));
    session.end();
    refuse = false;
    expect(await session.done).toHaveLength(1);
    expect(longest).toBeCloseTo(10, 1);
    expect(waiting).toEqual([true, false]);
  });

  test("gives up after the recording when the service stays away, and sends no silence", async () => {
    const away = new LiveSession(async () => { throw new ServiceBusy(); }, { onText: () => {} }, 0);
    away.add(sound(["voice", 2]));
    away.end();
    expect(away.done).rejects.toBeInstanceOf(ServiceBusy);
    let sent = 0;
    const silent = new LiveSession(async () => { sent++; return []; }, { onText: () => {} });
    silent.add(sound(["pause", 6]));
    await Bun.sleep(1);
    silent.end();
    expect(await silent.done).toEqual([]);
    expect(sent).toBe(0);
  });

  test("reads a file's pieces side by side and still in order, each second once", async () => {
    // Tones of a length of their own, so a piece says which part of the recording it is.
    const file = sound(...Array.from({ length: 12 }, (_, index) => [["voice", 6 + index % 3], ["pause", 0.5]] as Array<["voice" | "pause", number]>).flat());
    let running = 0, most = 0, calls = 0;
    const starts: number[] = [], texts: LiveText[] = [];
    const session = new LiveSession(async (piece) => {
      most = Math.max(most, ++running);
      // Later pieces answer first.
      await Bun.sleep(30 - calls++ * 4);
      running--;
      return Array.from({ length: Math.floor(piece.length / rate) }, (_, index) => ({ text: "word", start: index, end: index + 0.5 }));
    }, { onText: (text) => texts.push(text), onProgress: (seconds) => starts.push(seconds) });
    session.add(file);
    session.end();
    const words = await session.done;
    expect(most).toBe(3);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(starts.at(-1)).toBeCloseTo(file.length / rate, 1);
    for (let index = 1; index < words.length; index++) expect(words[index]!.start - words[index - 1]!.start).toBeGreaterThan(0);
    expect(Math.abs(words.length - file.length / rate)).toBeLessThan(calls + 1);
    for (let index = 1; index < texts.length; index++) expect(texts[index]!.settled.slice(0, texts[index - 1]!.settled.length)).toEqual(texts[index - 1]!.settled);
  });

  test("cancel ends it and keeps nothing", async () => {
    const session = new LiveSession((_, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))), { onText: () => {} });
    session.add(sound(["voice", 2]));
    await Bun.sleep(1);
    session.cancel();
    expect(session.done).rejects.toThrow("Cancelled");
  });
});

describe("Resampler", () => {
  for (const input of [48_000, 44_100, 16_000]) {
    test(`keeps a voice and its timing from ${input} Hz, without seams, and removes what would fold back`, () => {
      const run = (frequency: number) => {
        const resampler = new Resampler(input), parts: number[] = [];
        for (let at = 0; at < input; at += 4096) {
          const block = new Float32Array(Math.min(4096, input - at));
          for (let index = 0; index < block.length; index++) block[index] = 0.5 * Math.sin((at + index) * 2 * Math.PI * frequency / input);
          parts.push(...resampler.push(block));
        }
        parts.push(...resampler.flush());
        return new Float32Array(parts);
      };
      const voice = run(440);
      expect(Math.abs(voice.length - rate)).toBeLessThan(20);
      let worst = 0;
      for (let index = 100; index < rate - 100; index++) worst = Math.max(worst, Math.abs(voice[index]! - 0.5 * Math.sin(index * 2 * Math.PI * 440 / rate)));
      expect(worst).toBeLessThan(0.01);
      if (input > 20_000) expect(rms(run(11_000).subarray(200, rate - 200))).toBeLessThan(0.002);
    });
  }
});
