// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { arcAt, arcPath, dialSize, meterShare, sweepAt, voiceLayout, voiceLevel, voiceLoud } from "./instrument";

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
    expect(voiceLayout(100000).count).toBe(240);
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
