// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import type { Word } from "./formats";
import { ServiceBusy } from "./live-session";
import { groupVoices, hearVoices, wordPeople, type LocalVoice } from "./voices";

/** A voice as a direction; `angle` in degrees, so the likeness of two is the cosine between them. */
const voice = (piece: number, angle: number, turns: Array<[number, number]>, alone = 5): LocalVoice =>
  ({ piece, turns, alone, voice: [Math.cos(angle * Math.PI / 180), Math.sin(angle * Math.PI / 180)] });
const say = (text: string, start: number): Word[] => text.split(" ").map((word, index) => ({ text: word, start: start + index, end: start + index + 0.8 }));

describe("the people in a recording", () => {
  test("one person stays one, also when the server took them for two in one piece", () => {
    expect(new Set(groupVoices([voice(0, 0, [[0, 9]]), voice(0, 30, [[9, 20]]), voice(1, 10, [[20, 40]])])).size).toBe(1);
  });
  test("the same voices are found again in later pieces, whatever their order there", () => {
    const [a, b, c, d] = groupVoices([voice(0, 0, [[0, 5]]), voice(0, 90, [[5, 9]]), voice(1, 85, [[20, 25]]), voice(1, 5, [[25, 30]])]);
    expect([a, b]).toEqual([d, c]);
    expect(a).not.toBe(b);
  });
  test("two who sound different side by side never become one, however alike the rest is", () => {
    const [a, b] = groupVoices([voice(0, 0, [[0, 5]]), voice(0, 60, [[5, 9]]), voice(1, 20, [[20, 25]]), voice(2, 40, [[40, 45]])]);
    expect(a).not.toBe(b);
  });
  test("a stray sound does not become somebody, a quiet person in a long meeting does", () => {
    const long = Array.from({ length: 60 }, (_, piece) => voice(piece, 0, [[piece * 10, piece * 10 + 9]], 9));
    expect(new Set(groupVoices([...long, voice(60, 90, [[600, 603]], 3)])).size).toBe(1);
    expect(new Set(groupVoices([...long, voice(60, 90, [[600, 605]], 5)])).size).toBe(2);
  });
  test("a short sound joins the nearest person, and one without a voice belongs to nobody", () => {
    expect(groupVoices([voice(0, 0, [[0, 5]]), voice(1, 90, [[20, 25]]), voice(2, 80, [[40, 40.5]], 0.5), { piece: 2, turns: [[41, 41.2]], alone: 0.1, voice: null }])).toEqual([0, 1, 1, -1]);
  });
});

describe("the person behind each word", () => {
  const turns = [voice(0, 0, [[0, 3], [6, 9]]), voice(0, 90, [[3, 6]])];
  test("goes by who speaks, numbered by who speaks first", () => {
    expect(wordPeople(say("Wie geht es? Mir geht gut. Das freut mich.", 0), turns, [1, 0])).toEqual([0, 0, 0, 1, 1, 1, 0, 0, 0]);
  });
  test("a single word inside a sentence is a slip, a short answer after one is not", () => {
    const short = [voice(0, 0, [[0, 2], [3, 6]]), voice(0, 90, [[2, 3]])];
    expect(wordPeople(say("Das ist ein langer Satz hier.", 0), short, [0, 1])).toEqual([0, 0, 0, 0, 0, 0]);
    expect(wordPeople(say("Kommst du? Ja. Dann bis morgen.", 0), short, [0, 1])).toEqual([0, 0, 1, 0, 0, 0]);
  });
  test("without any voice everything is one person's", () => {
    expect(wordPeople(say("nur ein Rauschen", 0), [], [])).toEqual([0, 0, 0]);
  });
});

test("the recording is heard in pieces, timed on the whole, and a busy server is asked again", async () => {
  let calls = 0;
  const found = await hearVoices(new Float32Array(16_000 * 25), async (samples) => {
    if (++calls === 1) throw new ServiceBusy();
    return [{ window: 0, turns: [[1, samples.length / 16_000]], alone: 2, voice: [1, 0] }];
  }, new AbortController().signal);
  expect(calls).toBe(3);
  expect(found.map(({ piece, turns }) => ({ piece, turns }))).toEqual([{ piece: 0, turns: [[1, 20]] }, { piece: 20, turns: [[21, 25]] }]);
});
