// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
/**
 * The mic test's moving parts, drawn on canvas: the dial's fill, peak tick, preparing ring and
 * power-on sweep, and the voice line. Changing an SVG every frame is the slow path in Safari
 * (WebKit strokes dashed paths through CGPathApplyStrokedDashedPath, bug 199706), so the static
 * scale stays SVG and everything that moves is a plain arc or capsule here, drawn only when it
 * visibly changes. The geometry is pure, so it is tested without a browser.
 */

/** The quietest level the meter shows; anything below reads as silence. */
export const floorDb = -60;
/** The dial's drawing box, in CSS pixels: the SVG's viewBox and the canvas share it. */
export const dialSize = 320;
/** Room round the box for the peak tick, which stands outside the arc; the canvas is this much larger on every side. */
export const dialBleed = 12;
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
 * with 3.5 between them, a new level twenty times a second, ink, and ember where it is loud. Here the
 * line also glides: its position follows time, not frames, so it moves alike at 60 and 120 Hz.
 */
export const voiceBarWidth = 3;
export const voiceBarGap = 3.5;
export const voiceMaxBars = 280;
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

// The dial stands on black in both themes. Orange marks what happens now, as on the tape.
const ink = "#ffffff";
const ember = "#ff4f00";
const warn = "#ff8a80";
const ringRest = "#48484c";
const voiceInk = "rgba(31, 32, 30, 0.82)";

/** A voice quieter than this peak, normal speech, is lifted towards it in the voice line. */
export const voiceTargetDb = -20;
/** At most this much, so the room's own noise stays a row of dots. */
export const voiceLiftDb = 24;
/** How fast the lift returns after a loud moment, in dB a second. */
const voiceLiftPerSecond = 8;

/** How long one bar takes to form and to travel one place to the left. */
export const voiceBarSeconds = 0.05;

/**
 * The voice line's state. Levels are placed by elapsed time: the newest bar grows with the voice
 * while it slides in, and the part of a bar already travelled carries over from frame to frame.
 */
export class VoiceLine {
  /** The heights now shown, oldest first; the last one is the bar sliding in. */
  readonly shown = new Float32Array(voiceMaxBars + 1);
  /** How far the line has travelled towards its next place, 0 up to 1. */
  phase = 0;
  private readonly levels = new Float32Array(voiceMaxBars + 1);
  /** The loudest recent peak, falling slowly: what the lift is measured from. */
  private loudest = voiceTargetDb - voiceLiftDb;

  /** Moves the line on by one frame of `seconds`, during which the signal peaked at `peakDb`. */
  advance(seconds: number, peakDb: number) {
    // Raw microphones differ by 20 dB and more between browsers and Macs. The line shows that and
    // how the voice moves, so it lifts a quiet one; the dial and the readouts keep the true level.
    this.loudest = Math.max(peakDb, voiceTargetDb - voiceLiftDb, this.loudest - voiceLiftPerSecond * seconds);
    const lifted = peakDb + Math.max(0, voiceTargetDb - this.loudest);
    this.phase += seconds / voiceBarSeconds;
    while (this.phase >= 1) {
      this.phase -= 1;
      this.levels.copyWithin(0, 1);
      this.shown.copyWithin(0, 1);
      this.levels[voiceMaxBars] = 0;
      this.shown[voiceMaxBars] = 0;
    }
    this.levels[voiceMaxBars] = Math.max(this.levels[voiceMaxBars]!, voiceLevel(lifted));
    // The heights ease towards their levels, as the composer's bars do.
    const ease = 1 - Math.exp(-seconds / 0.06);
    for (let index = 0; index <= voiceMaxBars; index++) this.shown[index]! += (this.levels[index]! - this.shown[index]!) * ease;
  }
}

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
  const scale = width / (dialSize + 2 * dialBleed);
  context.setTransform(scale, 0, 0, scale, dialBleed * scale, dialBleed * scale);
  context.lineWidth = arcWidth;
  context.lineCap = "round";
  stroke(context, 0, frame.fill, ink);
  if (frame.sweep && frame.sweep.opacity > 0) {
    context.globalAlpha = frame.sweep.opacity;
    stroke(context, 0, frame.sweep.reach, ember);
    context.globalAlpha = 1;
  }
  if (frame.peak !== undefined && frame.peak > 0) {
    const inner = arcAt(frame.peak, arcRadius + 8), outer = arcAt(frame.peak, arcRadius + 17);
    context.lineWidth = 2.5;
    context.beginPath();
    context.moveTo(inner.x, inner.y);
    context.lineTo(outer.x, outer.y);
    context.strokeStyle = frame.hot ? warn : ink;
    context.stroke();
  }
}

/** The ring's capsules: the voice line bent round the dial, one every 3 degrees. */
export const ringBars = 91;
/**
 * How far the preparation is after `seconds`, 0 to 1. The browser reports no progress, but Safari
 * takes about 6 seconds: an even pace to 90 % by then, slower after it, and 100 % only when ready.
 */
export const ringProgress = (seconds: number) => seconds < 5.4 ? Math.max(0, seconds) / 6 : 0.9 + 0.09 * (1 - Math.exp(-(seconds - 5.4) / 1.5));

/**
 * One capsule of the ring at a moment: its length, and how lit it is, 0 to 1. The ring reads as a
 * progress bar: even capsules, longer once lit, with one soft swell running through them.
 */
export function ringBar(index: number, seconds: number, progress: number) {
  const swell = ((1 + Math.sin(index * 0.12 - seconds * 3)) / 2) ** 3;
  const lit = Math.min(1, Math.max(0, progress * (ringBars + 3) - index) / 3);
  return { length: 8 + swell * 2 + lit * (4 + swell * 4), lit };
}

/** Draws the ring while the browser asks for the microphone (progress 0) and while it is prepared. */
export function drawRing(canvas: HTMLCanvasElement | null, seconds: number, progress: number) {
  const prepared = prepare(canvas);
  if (!prepared) return;
  const { context, width } = prepared;
  const scale = width / (dialSize + 2 * dialBleed), middle = width / 2;
  context.lineWidth = voiceBarWidth;
  context.lineCap = "round";
  for (let index = 0; index < ringBars; index++) {
    const { length, lit } = ringBar(index, seconds, progress);
    const angle = arcAngle(index / (ringBars - 1)), half = Math.max(0.01, (length - voiceBarWidth) / 2);
    const x = scale * Math.cos(angle), y = scale * Math.sin(angle);
    context.setTransform(x, y, -y, x, middle, middle);
    context.beginPath();
    context.moveTo(arcRadius - half, 0);
    context.lineTo(arcRadius + half, 0);
    if (lit < 1) { context.globalAlpha = 1; context.strokeStyle = ringRest; context.stroke(); }
    if (lit > 0) { context.globalAlpha = lit; context.strokeStyle = ember; context.stroke(); }
  }
  context.globalAlpha = 1;
}

/**
 * Draws the voice line, newest on the right. While it glides, the newest bar fades in at the right
 * end as the oldest fades out at the left; without gliding (reduced motion) it moves bar by bar.
 */
export function drawVoiceLine(canvas: HTMLCanvasElement | null, line: VoiceLine, glide = true, ink = voiceInk, loudInk = ember) {
  const prepared = prepare(canvas);
  if (!prepared) return;
  const { context, width, height } = prepared;
  const scale = width / (canvas!.clientWidth || width);
  const { count, pitch, left } = voiceLayout(width, scale);
  const bar = voiceBarWidth * scale, rest = 3 * scale, reach = height - rest;
  const phase = glide ? line.phase : 0, first = line.shown.length - 1 - count;
  const add = (path: Path2D, index: number) => {
    const barHeight = rest + line.shown[first + index]! * reach;
    path.roundRect(left + (index - phase) * pitch, (height - barHeight) / 2, bar, barHeight, bar / 2);
  };
  const colour = (index: number) => line.shown[first + index]! > voiceLoud ? loudInk : ink;
  // Two paths, one per colour, instead of a fill for each of up to 280 bars.
  const quiet = new Path2D(), loud = new Path2D();
  for (let index = 1; index < count; index++) add(colour(index) === loudInk ? loud : quiet, index);
  context.fillStyle = ink;
  context.fill(quiet);
  context.fillStyle = loudInk;
  context.fill(loud);
  for (const [index, opacity] of [[0, 1 - phase], [count, phase]] as const) {
    if (!opacity) continue;
    const end = new Path2D();
    add(end, index);
    context.globalAlpha = opacity;
    context.fillStyle = colour(index);
    context.fill(end);
  }
  context.globalAlpha = 1;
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
