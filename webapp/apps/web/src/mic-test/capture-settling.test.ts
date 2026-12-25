// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { CaptureSettling, channelMix } from "./capture-settling";

/** Runs 60 frames a second for 12 s; `stalls` are [start, length] in ms. Returns when each state began, in seconds. */
function run(stalls: Array<[number, number]>, expected = true) {
  const settling = new CaptureSettling(expected), began: Record<string, number> = {};
  for (let ms = 0; ms < 12_000; ms += 1000 / 60) {
    const state = settling.add(1 / 60, !stalls.some(([start, length]) => ms >= start && ms < start + length));
    began[state] ??= ms / 1000;
  }
  return began;
}

describe("the mono signal", () => {
  test("keeps the voice at full level when one channel is empty, as in Safari", () => {
    expect(channelMix(0.05, 0)).toEqual([1, 0]);
    expect(channelMix(0, 0.05)).toEqual([0, 1]);
    expect(channelMix(0.05, 0.04)).toEqual([0.5, 0.5]);
    expect(channelMix(0, 0)).toEqual([1, 0]);
  });
});

describe("the browser's microphone setup", () => {
  test("is not assumed in other browsers, not even when a busy computer stalls", () => {
    const began = run([[100, 300]], false);
    expect(began.settling).toBeUndefined();
    expect(began.settled).toBe(0);
  });

  test("lasts until a second after Safari drops its voice processor", () => {
    // Recorded in Safari 27.2 on a MacBook Pro.
    const began = run([[52, 708], [1043, 417], [4478, 382], [5141, 352]]);
    expect(began.settling).toBeLessThan(0.3);
    expect(began.settled).toBeGreaterThan(5.5);
    expect(began.settled).toBeLessThan(6.8);
  });

  test("is waited for from the start in Safari, whose first stall can come late", () => {
    // Recorded in Safari 27.2: the second start on the same page, without a permission dialog.
    const began = run([[646, 367], [1297, 416], [5031, 383], [5698, 366]]);
    expect(began.settling).toBe(0);
    expect(began.settled).toBeCloseTo(7.05, 0);
  });

  test("is over after about two seconds in a WebKit that no longer does it", () => {
    expect(run([]).settled).toBeCloseTo(2.2, 1);
  });

  test("ends when nothing stalls any more, and after 8 seconds in any case", () => {
    // Recorded in Safari right after another test: the processor went early.
    expect(run([[43, 149], [1794, 383], [2460, 350]]).settled).toBeCloseTo(6.4, 0);
    expect(run(Array.from({ length: 24 }, (_, index) => [index * 500, 300])).settled).toBeCloseTo(8, 0);
  });
});
