// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
/** The audio clock standing still this long is a stall; between frames it pauses for 50 ms at most. */
const stallSeconds = 0.12;

/**
 * Notices when the browser is still setting up the microphone. On a Mac, WebKit runs every new
 * capture next to a spare instance of Apple's voice processor, even with all processing off: until
 * WebKit drops the spare about 5 seconds later the voice arrives some 20 dB too quiet, and the audio
 * clock stands still when it is created and again when it goes. A page cannot prevent it (Safari
 * 27.2, GPUConnectionToWebProcess::updateCaptureAccess); newer WebKit code creates the spare only
 * for pages that ask for echo cancellation. Nothing reports when it is over, so the stalls are the
 * sign. Readings from that time would call a good microphone too quiet. Other browsers never do
 * this, and a hiccup of a busy computer there must not look like it: they are settled at once.
 * See https://github.com/musetric/musetric/issues/1870 and https://bugs.webkit.org/show_bug.cgi?id=320452.
 */
export class CaptureSettling {
  /** Settling where the browser is known to set up every capture, then settled for good. */
  state: "settling" | "settled";
  private elapsed = 0;
  private stalled = 0;
  private steady = 0;
  private dropped = false;
  private began = false;

  constructor(expected: boolean) { this.state = expected ? "settling" : "settled"; }

  /** Adds one frame that lasted `seconds`, during which the audio clock moved on or stood still. */
  add(seconds: number, clockMoved: boolean) {
    if (this.state === "settled") return this.state;
    this.elapsed += seconds;
    this.stalled = clockMoved ? 0 : this.stalled + seconds;
    const stall = this.stalled >= stallSeconds;
    this.steady = stall ? 0 : this.steady + seconds;
    if (stall) this.began = true;
    if (stall && this.elapsed - this.stalled >= 3) this.dropped = true;
    // This WebKit no longer does it: in every recording the first stall began within 1.8 s.
    if (!this.began && this.elapsed >= 2.2) this.state = "settled";
    // The processor is gone, or nothing has stalled for longer than it is ever kept; 8 s at most.
    if (this.steady >= (this.dropped ? 1 : 3.5) || this.elapsed >= 8) this.state = "settled";
    return this.state;
  }
}

/**
 * WebKit offers no noiseSuppression constraint, Chromium and Firefox do. Its first stall can come
 * 0.6 s after the opening, too late to wait for before showing the instrument. Only the Mac does
 * this; iPhone and iPad (which calls itself a Mac) have a touch screen.
 */
export const expectsSettling = () => navigator.maxTouchPoints === 0 && !navigator.mediaDevices.getSupportedConstraints().noiseSuppression;

/**
 * How much of the left and right channel make up the mono signal. Both when both carry the voice;
 * only the one that does when the other is empty (20 dB or more below it).
 */
export function channelMix(left: number, right: number): [number, number] {
  if (right <= left * 0.1) return [1, 0];
  if (left <= right * 0.1) return [0, 1];
  return [0.5, 0.5];
}
