// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { apart, at, boxAt, type Band, type Box, type Item } from "./chart-labels.ts";
import { parseChart, scatterBands, scatterLayout, type ScatterChart } from "./chart.ts";

const scatter = (points: ScatterChart["points"], extra: object = {}) => parseChart(JSON.stringify({
  kind: "scatter",
  title: "Parakeet Ultra transcribed English 2.4 times faster than Whisper large-v3-turbo at nearly the same error rate.",
  x: { metric: "Speed", unit: "times real time", decimals: 1 },
  y: { metric: "Word error rate", unit: "%", lowerIsBetter: true, decimals: 2 },
  highlight: ["Parakeet Ultra"],
  points,
  source: "clemii benchmark",
  ...extra,
})).chart as ScatterChart;

/** The English speech benchmark whose labels ran over each other on phones (published article, December 2026). */
const benchmark = scatter([
  { label: "Whisper large-v3-turbo", x: 22.7, y: 4.4 },
  { label: "Whisper small", x: 47.5, y: 6.09 },
  { label: "Parakeet v3", x: 53.7, y: 5.2 },
  { label: "Parakeet Ultra", x: 55, y: 4.63 },
  { label: "Parakeet v2", x: 60.6, y: 4.4 },
  { label: "Whisper base", x: 99.1, y: 10.67 },
]);

/** A worst case: many points packed into one corner. */
const crowded = scatter(Array.from({ length: 14 }, (_, index) => ({ label: `Model number ${index + 1}`, x: 50 + (index % 4), y: 5 + Math.floor(index / 4) * 0.1 })), { highlight: ["Model number 3"] });

/** Plot widths of the article column at viewports of 320, 360, 390, 430, 600, 800 and 1280 px (20px gutters, 740px column). */
const widths = [280, 320, 350, 390, 560, 740];
const intersects = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
/** The gap between a box and a point, 0 when the point is inside. */
const gap = (box: Box, x: number, y: number) => Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));

describe("scatter labels", () => {
  for (const [name, chart] of [["the speech benchmark", benchmark], ["a crowded corner", crowded]] as const) {
    test(`${name}: at every width, labels clear each other, every marker and the tick labels, inside the plot and beside their own marker`, () => {
      const layout = scatterLayout(chart, "en");
      for (const width of widths) {
        const { placements, key } = layout.layouts.find(({ band }) => band.from <= width && width <= band.to)!;
        const boxes = placements.map((placement) => ({ placement, box: boxAt(placement.item, width) }));
        // Every point is labelled once: by its label, or by a number and the key.
        expect(new Set([...placements.filter((p) => p.kind === "label").map((p) => p.label), ...key.map((entry) => entry.label)]))
          .toEqual(new Set(chart.points.map((point) => point.label)));
        for (const [index, { placement, box }] of boxes.entries()) {
          const where = `${name} at ${width}px: ${placement.text}`;
          expect(box.left, where).toBeGreaterThanOrEqual(0);
          expect(box.right, where).toBeLessThanOrEqual(width);
          for (const other of boxes.slice(index + 1)) expect(intersects(box, other.box), `${where} over ${other.placement.text}`).toBe(false);
          // No text over a marker's circle (plus its 1.5px ring).
          for (const marker of layout.markers) expect(gap(box, at(marker.x, width), marker.y), `${where} over the marker of ${marker.label}`).toBeGreaterThanOrEqual(marker.r + 1);
          for (const tick of layout.obstacles) expect(intersects(box, boxAt(tick, width)), `${where} over a tick label`).toBe(false);
          const own = layout.markers.find((marker) => marker.label === placement.label)!;
          const ownX = at(own.x, width);
          if (!placement.leader) {
            // Beside its marker: within 6px of the marker's edge.
            expect(gap(box, ownX, own.y), where).toBeLessThanOrEqual(own.r + 6);
          } else {
            // A leader runs from the marker's edge to the text's edge, and stays short.
            const { y1, y2 } = placement.leader;
            expect([y1, y2].some((y) => Math.abs(y - (own.y - own.r - 1)) < 0.01 || Math.abs(y - (own.y + own.r + 1)) < 0.01), where).toBe(true);
            expect([y1, y2].some((y) => Math.abs(y - box.top) < 0.01 || Math.abs(y - box.bottom) < 0.01), where).toBe(true);
            expect(ownX >= box.left - 9 && ownX <= box.right + 9, where).toBe(true);
            expect(y2 - y1, where).toBeLessThanOrEqual(52);
            const line: Box = { left: ownX - 0.75, right: ownX + 0.75, top: y1, bottom: y2 };
            for (const other of boxes) if (other.placement !== placement) expect(intersects(line, other.box), `${where}: its leader crosses ${other.placement.text}`).toBe(false);
          }
        }
      }
    });
  }

  test("the speech benchmark labels every point beside it from a 360px phone up; a 320px phone numbers one", () => {
    const layouts = scatterLayout(benchmark, "en").layouts;
    for (const { band, key } of layouts.slice(1)) expect(key, band.name).toEqual([]);
    expect(layouts[0]!.key).toEqual([{ number: 1, label: "Whisper large-v3-turbo" }]);
    // The highlight always keeps its own label.
    for (const { placements } of layouts) expect(placements.find((p) => p.label === "Parakeet Ultra")!.kind).toBe("label");
  });

  test("apart holds at every width of a band, not only at its ends", () => {
    const band: Band = { name: "test", from: 300, to: 700 };
    // At 300px a is left of b; at 700px b is left of a: they cross in between.
    const a: Item = { x: { share: 0.5, offset: -40 }, width: 30, top: 0, bottom: 10, anchor: "start" };
    const b: Item = { x: { share: 0.4, offset: 0 }, width: 30, top: 0, bottom: 10, anchor: "start" };
    expect(apart(a, b, band)).toBe(false);
    expect(apart(a, { ...b, top: 20, bottom: 30 }, band)).toBe(true);
  });

  test("the bands cover every plot width from a small phone to the article column", () => {
    scatterBands.forEach((band, index) => { if (index) expect(band.from).toBe(scatterBands[index - 1]!.to + 1); });
    expect(scatterBands[0]!.from).toBeLessThanOrEqual(280);
    expect(scatterBands.at(-1)!.to).toBeGreaterThanOrEqual(740);
  });
});
