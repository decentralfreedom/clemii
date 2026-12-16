// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Where the labels of a scatter plot go. The plot is drawn once for every width
// (chart.ts): horizontal positions are a share of the width plus pixels, vertical
// ones are pixels. A width band is a range of plot widths; labels are placed once
// per band, and the page shows the band's labels for its width (article.css).
//
// The guarantee is exact for every width of a band, not only the widths tried:
// every edge is linear in the width, so two boxes that are apart vertically stay
// apart, and a box left of another at both ends of the band is left of it at every
// width between. A label is only placed where that holds against every other
// label, every marker, every leader line and every tick label, inside the plot.
//
// Each label goes beside its marker (right, left, above, below, the diagonals);
// where none of those is free, a little further away with a short leader line to
// its marker; where nothing is free, the marker gets a number and the label goes
// in a key below the plot. Labels are never drawn over anything.
// Free of Node-only code (see AGENTS.md).

export type Anchor = "start" | "middle" | "end";
/** A horizontal position: a share of the plot's width plus pixels. */
export type X = { share: number; offset: number };
export const at = (x: X, width: number) => x.share * width + x.offset;

/** A box whose horizontal position follows the plot's width; `x` is its anchor (left edge, middle or right edge). */
export type Item = { x: X; width: number; top: number; bottom: number; anchor: Anchor };
export type Box = { left: number; right: number; top: number; bottom: number };

export function boxAt(item: Item, width: number): Box {
  const x = at(item.x, width);
  const left = item.anchor === "start" ? x : item.anchor === "end" ? x - item.width : x - item.width / 2;
  return { left, right: left + item.width, top: item.top, bottom: item.bottom };
}

/** A range of plot widths, in CSS pixels, laid out together. */
export type Band = { name: string; from: number; to: number };

/** Space kept between a label and anything else. */
const margin = 2;

/** Whether two items stay apart at every width of a band. */
export function apart(a: Item, b: Item, band: Band) {
  if (a.bottom + margin <= b.top || b.bottom + margin <= a.top) return true;
  const ends = [boxAt(a, band.from), boxAt(b, band.from), boxAt(a, band.to), boxAt(b, band.to)] as const;
  const [a0, b0, a1, b1] = ends;
  return (a0.right + margin <= b0.left && a1.right + margin <= b1.left) || (b0.right + margin <= a0.left && b1.right + margin <= a1.left);
}

/** Whether an item stays inside the plot at every width of a band. */
export function inside(item: Item, band: Band, top: number, bottom: number) {
  if (item.top < top || item.bottom > bottom) return false;
  return [band.from, band.to].every((width) => {
    const box = boxAt(item, width);
    return box.left >= 0 && box.right <= width;
  });
}

export type Marker = { label: string; x: X; y: number; r: number; highlight: boolean };

export type Placement = {
  label: string;
  /** "label": the label itself; "number": the marker's number in the key. */
  kind: "label" | "number";
  text: string;
  item: Item;
  /** A line from the marker's edge to the label, at the marker's horizontal position. */
  leader?: { y1: number; y2: number };
};

export type BandLayout = { band: Band; placements: Placement[]; key: Array<{ number: number; label: string }> };

export type LabelInput = {
  markers: Marker[];
  /** What labels must not cover beside the markers: tick labels and the like. */
  obstacles: Item[];
  /** The vertical room labels have. */
  top: number;
  bottom: number;
  /** Font size of labels and of numbers, for the box heights. */
  font: number;
  numberFont: number;
  /** A conservative width of text: at least as wide as any font the page may use draws it. */
  widthOf: (text: string, size: number, bold: boolean) => number;
  bands: Band[];
};

/** A line of text as the browser boxes it, in ems above and below the baseline (the font's full ascent and descent, not only its letters). */
export const textAscent = 0.96;
export const textDescent = 0.26;

type Candidate = { item: Item; leader?: { y1: number; y2: number }; rank: number };

/** The places for a text of a width beside a marker, nearest first, then with a leader. */
function candidates(marker: Marker, width: number, size: number): Candidate[] {
  const ascent = size * textAscent;
  const descent = size * textDescent;
  const { x, y, r } = marker;
  const gap = 4;
  // The corner of a diagonal place sits just outside the circle (its own marker is not a box to it).
  const diagonal = (r + gap / 2) * Math.SQRT1_2;
  const shifted = (offset: number): X => ({ share: x.share, offset: x.offset + offset });
  // A text box from its top edge, or centred on the marker.
  const fromTop = (top: number) => ({ top, bottom: top + ascent + descent });
  const fromBottom = (bottom: number) => ({ top: bottom - ascent - descent, bottom });
  const centred = { top: y - (ascent + descent) / 2, bottom: y + (ascent + descent) / 2 };
  const near: Array<Omit<Item, "width">> = [
    { x: shifted(r + gap), anchor: "start", ...centred },
    { x: shifted(-r - gap), anchor: "end", ...centred },
    { x: shifted(0), anchor: "middle", ...fromBottom(y - r - gap) },
    { x: shifted(0), anchor: "middle", ...fromTop(y + r + gap) },
    { x: shifted(diagonal), anchor: "start", ...fromBottom(y - diagonal) },
    { x: shifted(-diagonal), anchor: "end", ...fromBottom(y - diagonal) },
    { x: shifted(diagonal), anchor: "start", ...fromTop(y + diagonal) },
    { x: shifted(-diagonal), anchor: "end", ...fromTop(y + diagonal) },
  ];
  const list: Candidate[] = near.map((place, rank) => ({ item: { ...place, width }, rank }));
  // Further up or down, joined by a vertical line from the marker to the text's edge.
  for (let distance = 8; distance <= 44; distance += 4) {
    for (const side of [-1, 1] as const) {
      for (const [anchor, offset] of [["middle", 0], ["start", -8], ["end", 8]] as const) {
        const edge = side < 0 ? y - r - gap - distance : y + r + gap + distance;
        const box = side < 0 ? fromBottom(edge) : fromTop(edge);
        list.push({
          item: { x: shifted(offset), anchor, width, ...box },
          leader: side < 0 ? { y1: edge, y2: y - r - 1 } : { y1: y + r + 1, y2: edge },
          rank: list.length,
        });
      }
    }
  }
  return list;
}

const leaderItem = (marker: Marker, leader: { y1: number; y2: number }): Item => ({ x: marker.x, width: 1.5, anchor: "middle", top: leader.y1, bottom: leader.y2 });
const markerItem = (marker: Marker): Item => ({ x: marker.x, width: 2 * marker.r + 2, anchor: "middle", top: marker.y - marker.r - 1, bottom: marker.y + marker.r + 1 });

/** Places the labels in one order: each takes the nearest free place, or a number when none is free. */
function placeInOrder(order: Marker[], input: LabelInput, band: Band) {
  const markers = input.markers.map((marker) => ({ label: marker.label, item: markerItem(marker) }));
  const placed: Item[] = [...input.obstacles];
  const placements: Placement[] = [];
  const fallbacks: Marker[] = [];
  let leaders = 0;
  let ranks = 0;
  const free = (candidate: Candidate, own: Marker) => {
    if (!inside(candidate.item, band, input.top, input.bottom)) return false;
    // Every place is built outside its own circle; other markers count as their boxes.
    const others = markers.filter((marker) => marker.label !== own.label).map((marker) => marker.item);
    if (![...placed, ...others].every((other) => apart(candidate.item, other, band))) return false;
    if (!candidate.leader) return true;
    const line = leaderItem(own, candidate.leader);
    // The line starts at its own marker, so it is checked against everything else.
    return [...placed, ...others].every((other) => apart(line, other, band));
  };
  for (const marker of order) {
    const width = input.widthOf(marker.label, input.font, marker.highlight);
    const found = candidates(marker, width, input.font).find((candidate) => free(candidate, marker));
    if (!found) { fallbacks.push(marker); continue; }
    placed.push(found.item);
    if (found.leader) { placed.push(leaderItem(marker, found.leader)); leaders++; }
    ranks += found.rank;
    placements.push({ label: marker.label, kind: "label", text: marker.label, item: found.item, ...(found.leader ? { leader: found.leader } : {}) });
  }
  // Numbers for the labels that found no place, in the order of the chart's points.
  const numbered = input.markers.filter((marker) => fallbacks.includes(marker));
  const key = numbered.map((marker, index) => ({ number: index + 1, label: marker.label }));
  let unplaced = 0;
  for (const [index, marker] of numbered.entries()) {
    const text = String(index + 1);
    const width = input.widthOf(text, input.numberFont, true);
    const found = candidates(marker, width, input.numberFont).find((candidate) => free(candidate, marker));
    // A number with no room at all stays off the plot; the table under the chart still holds the point.
    if (!found) { unplaced++; continue; }
    placed.push(found.item);
    if (found.leader) placed.push(leaderItem(marker, found.leader));
    placements.push({ label: marker.label, kind: "number", text, item: found.item, ...(found.leader ? { leader: found.leader } : {}) });
  }
  return { placements, key, score: [unplaced, fallbacks.filter((marker) => marker.highlight).length, fallbacks.length, leaders, ranks] as const };
}

const better = (a: readonly number[], b: readonly number[]) => {
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return a[index]! < b[index]!;
  return false;
};

/**
 * Places every label for every band. Orders are tried deterministically (the same
 * input always gives the same layout): the most crowded markers and the highlights
 * first, then shuffles from a fixed seed, keeping the order with the fewest numbers,
 * then the fewest leader lines, then the nearest places.
 */
export function placeLabels(input: LabelInput): BandLayout[] {
  return input.bands.map((band) => {
    const neighbours = (marker: Marker) => input.markers.filter((other) => other !== marker
      && Math.abs(at(other.x, band.from) - at(marker.x, band.from)) < 120 && Math.abs(other.y - marker.y) < 30).length;
    const first = [...input.markers].sort((a, b) => Number(b.highlight) - Number(a.highlight) || neighbours(b) - neighbours(a));
    let best = placeInOrder(first, input, band);
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let order = first;
    for (let attempt = 0; attempt < 80 && best.score.some((value) => value > 0); attempt++) {
      order = [...order];
      for (let index = order.length - 1; index > 0; index--) {
        const other = Math.floor(random() * (index + 1));
        [order[index], order[other]] = [order[other]!, order[index]!];
      }
      const tried = placeInOrder(order, input, band);
      if (better(tried.score, best.score)) best = tried;
    }
    return { band, placements: best.placements, key: best.key };
  });
}
