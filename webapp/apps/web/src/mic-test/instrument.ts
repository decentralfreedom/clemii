// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
/**
 * The mic test's moving parts, drawn on canvas: the dial's fill, peak tick, searching light and
 * power-on sweep, and the voice line. Changing an SVG every frame is the slow path in Safari
 * (WebKit strokes dashed paths through CGPathApplyStrokedDashedPath, bug 199706), so the static
 * scale stays SVG and everything that moves is a plain arc or capsule here, drawn only when it
 * visibly changes. The geometry is pure, so it is tested without a browser.
 */

/** The quietest level the meter shows; anything below reads as silence. */
export const floorDb = -60;
/** The dial's drawing box, in CSS pixels: the SVG's viewBox and the canvas share it. */
export const dialSize = 320;
/** A 270° arc round the switch, open at the bottom, -60 dBFS at the left end. */
export const arcDegrees = 270;
export const arcRadius = 148;
export const arcWidth = 10;
/** Peaks at or above this are drawn as a warning: the top of the target zone. */
export const hotDb = -3;

/** Where a level sits on the scale, 0 at -60 dBFS and 1 at 0 dBFS. */
export const meterShare = (db: number) => Math.min(1, Math.max(0, (db - floorDb) / -floorDb));
/** The angle of a share of the scale, in radians, clockwise from the x axis. */
export const arcAngle = (share: number) => (135 + share * arcDegrees) * Math.PI / 180;
export const arcAt = (share: number, radius = arcRadius) => ({ x: dialSize / 2 + radius * Math.cos(arcAngle(share)), y: dialSize / 2 + radius * Math.sin(arcAngle(share)) });
/** The whole scale as an SVG path, for the static track and target band. */
export const arcPath = (from = 0, to = 1) => {
  const start = arcAt(from), end = arcAt(to);
  return `M ${start.x} ${start.y} A ${arcRadius} ${arcRadius} 0 ${(to - from) * arcDegrees > 180 ? 1 : 0} 1 ${end.x} ${end.y}`;
};

/**
 * The voice line, as clemii's composer draws it (ClemiiWaveform in the Mac app): capsules 3 wide
 * with 3.5 between them, a new level about ten times a second, ink, and ember where it is loud.
 */
export const voiceBarWidth = 3;
export const voiceBarGap = 3.5;
export const voiceMaxBars = 240;
/** Loud bars, above this shaped level, are ember (the composer's loudTint). */
export const voiceLoud = 0.6;
/** The composer's shaping (HUDModel.pushLevel): room noise stays flat, speech fills the bar. */
export function voiceLevel(peakDb: number) {
  const gate = 0.02, gain = 1.7;
  const amplitude = Math.min(1, Math.max(0, 10 ** (peakDb / 20)));
  return amplitude <= gate ? 0 : Math.min(1, ((amplitude - gate) / (1 - gate)) ** 0.45 * gain);
}
/** How many bars fit a width, and where the first one starts so the line is centred. */
export function voiceLayout(width: number, scale = 1) {
  const pitch = (voiceBarWidth + voiceBarGap) * scale, gap = voiceBarGap * scale;
  const count = Math.max(0, Math.min(voiceMaxBars, Math.floor((width + gap) / pitch)));
  return { count, pitch, left: (width - (count * pitch - gap)) / 2 };
}

const ink = "#1d1d1f";
const ember = "#f98012";
const warn = "#b4235f";

/** Matches the canvas's backing store to its box at the screen's density (at most 2x). */
function prepare(canvas: HTMLCanvasElement | null) {
  if (!canvas) return undefined;
  const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
  const width = Math.round(canvas.clientWidth * ratio), height = Math.round(canvas.clientHeight * ratio);
  if (!width || !height) return undefined;
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, width, height);
  return { context, width, height };
}

export type DialFrame = {
  /** The level's share of the scale; nothing is drawn at 0. */
  fill: number;
  /** The recent peak's share, drawn as a tick outside the arc. */
  peak?: number;
  hot?: boolean;
  /** While the browser asks: where the searching light is, 0 to 1 round the scale. */
  seek?: number;
  /** Once granted: how far the power-on sweep has come, 0 to 1, and how bright it still is. */
  sweep?: { reach: number; opacity: number };
};

function stroke(context: CanvasRenderingContext2D, from: number, to: number, colour: string) {
  if (to - from <= 0) return;
  context.beginPath();
  context.arc(dialSize / 2, dialSize / 2, arcRadius, arcAngle(from), arcAngle(to));
  context.strokeStyle = colour;
  context.stroke();
}

/** Draws one frame of the dial's moving parts. */
export function drawDial(canvas: HTMLCanvasElement | null, frame: DialFrame) {
  const prepared = prepare(canvas);
  if (!prepared) return;
  const { context, width } = prepared;
  context.setTransform(width / dialSize, 0, 0, width / dialSize, 0, 0);
  context.lineWidth = arcWidth;
  context.lineCap = "round";
  if (frame.seek !== undefined) {
    const from = frame.seek % 1, length = 0.12;
    stroke(context, from, Math.min(1, from + length), ember);
    if (from + length > 1) stroke(context, 0, from + length - 1, ember);
  }
  stroke(context, 0, frame.fill, ink);
  if (frame.sweep && frame.sweep.opacity > 0) {
    context.globalAlpha = frame.sweep.opacity;
    stroke(context, 0, frame.sweep.reach, ember);
    context.globalAlpha = 1;
  }
  if (frame.peak !== undefined && frame.peak > 0) {
    const inner = arcAt(frame.peak, arcRadius + 8), outer = arcAt(frame.peak, arcRadius + 18);
    context.lineWidth = 2.5;
    context.beginPath();
    context.moveTo(inner.x, inner.y);
    context.lineTo(outer.x, outer.y);
    context.strokeStyle = frame.hot ? warn : ink;
    context.stroke();
  }
}

/** Draws the voice line from its shown heights, newest on the right. */
export function drawVoiceLine(canvas: HTMLCanvasElement | null, shown: Float32Array) {
  const prepared = prepare(canvas);
  if (!prepared) return;
  const { context, width, height } = prepared;
  const scale = width / (canvas!.clientWidth || width);
  const { count, pitch, left } = voiceLayout(width, scale);
  const bar = voiceBarWidth * scale, rest = 3 * scale, reach = height - rest;
  for (let index = 0; index < count; index++) {
    const level = shown[shown.length - count + index]!;
    const barHeight = rest + level * reach;
    context.fillStyle = level > voiceLoud ? ember : "rgba(31, 32, 30, 0.82)";
    context.beginPath();
    context.roundRect(left + index * pitch, (height - barHeight) / 2, bar, barHeight, bar / 2);
    context.fill();
  }
}

/** Clears a canvas, as when the test stops. */
export function clearCanvas(canvas: HTMLCanvasElement | null) {
  canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
}

/** The power-on sweep's shape over its 1.2 s: rise to the end, then fade. */
export function sweepAt(elapsedMs: number) {
  const t = elapsedMs / 1200;
  if (t >= 1) return undefined;
  const rise = Math.min(1, t / 0.45);
  const reach = rise < 0.5 ? 2 * rise * rise : 1 - (-2 * rise + 2) ** 2 / 2;
  return { reach, opacity: t < 0.45 ? 1 : 1 - (t - 0.45) / 0.55 };
}
