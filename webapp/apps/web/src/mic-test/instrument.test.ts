// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { arcAt, arcPath, arcRadius, dialBleed, dialSize, meterShare, ringBar, ringBars, ringProgress, sweepAt, voiceBarSeconds, voiceLayout, voiceLevel, VoiceLine, voiceLoud } from "./instrument";

describe("the dial's scale", () => {
  test("runs from -60 dBFS at the left end to 0 dBFS at the right, clamped outside", () => {
    expect(meterShare(-60)).toBe(0);
    expect(meterShare(-30)).toBe(0.5);
    expect(meterShare(0)).toBe(1);
    expect(meterShare(-90)).toBe(0);
    expect(meterShare(6)).toBe(1);
  });

  test("is a 270° arc open at the bottom, symmetric about the vertical centre line", () => {
    const start = arcAt(0), middle = arcAt(0.5), end = arcAt(1);
    expect(middle.x).toBeCloseTo(dialSize / 2, 6);
    expect(middle.y).toBeLessThan(dialSize / 2);
    expect(start.y).toBeCloseTo(end.y, 6);
    expect(start.x + end.x).toBeCloseTo(dialSize, 6);
    expect(start.y).toBeGreaterThan(dialSize / 2);
  });

  test("draws the whole scale as one large arc and a short span as a small one", () => {
    expect(arcPath()).toMatch(/ A 148 148 0 1 1 /);
    expect(arcPath(0.5, 0.95)).toMatch(/ A 148 148 0 0 1 /);
  });
});

describe("the voice line", () => {
  test("shapes levels like the composer: the room stays flat, speech fills the bar", () => {
    // HUDModel.pushLevel: a gate at 0.02 amplitude, then ((a - gate) / (1 - gate))^0.45 * 1.7, capped at 1.
    expect(voiceLevel(-60)).toBe(0);
    expect(voiceLevel(20 * Math.log10(0.019))).toBe(0);
    expect(voiceLevel(-20)).toBeCloseTo(((0.1 - 0.02) / 0.98) ** 0.45 * 1.7, 6);
    expect(voiceLevel(0)).toBe(1);
    // Normal speech peaks (-20 to -10 dBFS) reach the composer's loud tint only near the top.
    expect(voiceLevel(-20)).toBeLessThan(voiceLoud);
    expect(voiceLevel(-6)).toBeGreaterThan(voiceLoud);
  });

  test("rises with the level and never falls as the voice gets louder", () => {
    let last = -1;
    for (let db = -60; db <= 0; db += 0.5) {
      const level = voiceLevel(db);
      expect(level).toBeGreaterThanOrEqual(last);
      last = level;
    }
  });

  test("lays out 3 px capsules 3.5 px apart, centred, as many as fit", () => {
    const { count, pitch, left } = voiceLayout(650);
    expect(pitch).toBe(6.5);
    expect(count).toBe(100);
    expect(left).toBeCloseTo((650 - (100 * 6.5 - 3.5)) / 2, 6);
    // At 2x the same CSS width is twice the device pixels and holds the same bars.
    expect(voiceLayout(1300, 2).count).toBe(100);
    expect(voiceLayout(100000).count).toBe(280);
  });
});

describe("the voice line's movement", () => {
  /** Runs 2 seconds of a held level and returns how many places the line travelled. */
  const travel = (fps: number) => {
    const line = new VoiceLine();
    let places = 0, last = 0, largest = 0;
    for (let frame = 0; frame < fps * 2; frame++) {
      line.advance(1 / fps, -20);
      const step = (line.phase - last + 1) % 1;
      places += step;
      largest = Math.max(largest, step);
      last = line.phase;
    }
    return { places, largest, line };
  };

  test("travels the same distance at 60 and 120 frames a second, a little on every frame", () => {
    for (const fps of [60, 120]) {
      const { places, largest, line } = travel(fps);
      expect(places).toBeCloseTo(2 / voiceBarSeconds, 3);
      expect(largest).toBeCloseTo(1 / fps / voiceBarSeconds, 3);
      // Bars that have settled stand at the level's height.
      expect(line.shown.at(-8)).toBeCloseTo(voiceLevel(-20), 2);
    }
  });

  test("lifts a quiet voice to where normal speech stands, and leaves the room's noise as dots", () => {
    const settled = (db: number) => {
      const line = new VoiceLine();
      for (let frame = 0; frame < 120; frame++) line.advance(1 / 60, db);
      return line.shown.at(-8)!;
    };
    expect(settled(-35)).toBeCloseTo(voiceLevel(-20), 2);
    expect(settled(-10)).toBeCloseTo(voiceLevel(-10), 2);
    expect(settled(-59)).toBe(0);
  });

  test("shows a word at once in the bar sliding in, and keeps the peak of its moment", () => {
    const line = new VoiceLine();
    line.advance(0.016, -12);
    expect(line.shown.at(-1)).toBeGreaterThan(0.1);
    for (let frame = 0; frame < 30; frame++) line.advance(0.016, -60);
    expect(Math.max(...line.shown)).toBeCloseTo(voiceLevel(-12), 1);
  });
});

describe("the ring while the microphone is prepared", () => {
  test("fills from the left end, always forward, and completes only when told", () => {
    expect(ringProgress(3)).toBeCloseTo(0.5, 6);
    let last = 0;
    for (let seconds = 0; seconds <= 8; seconds += 0.1) {
      const progress = ringProgress(seconds);
      expect(progress).toBeGreaterThanOrEqual(last);
      expect(progress).toBeLessThan(1);
      last = progress;
    }
    const lit = (progress: number) => Array.from({ length: ringBars }, (_, index) => ringBar(index, 1, progress).lit);
    expect(Math.max(...lit(0))).toBe(0);
    expect(Math.min(...lit(1))).toBe(1);
    expect(lit(0.5)[0]).toBe(1);
    expect(lit(0.5).at(-1)).toBe(0);
  });

  test("moves softly and stays inside its canvas", () => {
    let step = 0, longest = 0;
    for (let seconds = 0; seconds < 8; seconds += 1 / 60) for (let index = 0; index < ringBars; index++) {
      const now = ringBar(index, seconds, 0.5).length;
      step = Math.max(step, Math.abs(ringBar(index, seconds + 1 / 60, 0.5).length - now));
      longest = Math.max(longest, now);
    }
    expect(step).toBeLessThan(1.2);
    expect(longest).toBeLessThan(2 * (dialSize / 2 + dialBleed - arcRadius));
  });
});

describe("the power-on sweep", () => {
  test("reaches the end of the scale, then fades out within 1.2 seconds", () => {
    expect(sweepAt(0)).toEqual({ reach: 0, opacity: 1 });
    expect(sweepAt(540)!.reach).toBeCloseTo(1, 6);
    expect(sweepAt(540)!.opacity).toBeCloseTo(1, 6);
    expect(sweepAt(870)!.opacity).toBeCloseTo(0.5, 2);
    expect(sweepAt(1200)).toBeUndefined();
  });
});
