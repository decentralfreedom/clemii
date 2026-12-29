// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { modelSampleRate } from "./audio";

const divisor = (a: number, b: number): number => b ? divisor(b, a % b) : a;
/** Zero crossings of the filter on each side: more is steeper and slower. */
const lobes = 16;

/**
 * Brings the microphone's sound to the model's 16 kHz block by block, while it is recorded.
 * A windowed-sinc filter takes out everything above 8 kHz first, which dropping samples would
 * fold back into the voice. Blocks join without a seam: the filter's history is carried over.
 */
export class Resampler {
  private readonly up: number;
  private readonly down: number;
  private readonly reach: number;
  private readonly filters: Float32Array[];
  private history: Float32Array;
  /** Where the next output sample lies in `history`, in input samples times `up`. */
  private position: number;

  constructor(inputRate: number, outputRate = modelSampleRate) {
    const common = divisor(inputRate, outputRate);
    this.up = outputRate / common;
    this.down = inputRate / common;
    const cutoff = Math.min(1, outputRate / inputRate) * 0.94;
    this.reach = Math.ceil(lobes / cutoff);
    this.filters = Array.from({ length: this.up }, (_, phase) => {
      const taps = new Float32Array(this.reach * 2);
      let sum = 0;
      for (let index = 0; index < taps.length; index++) {
        const x = index - this.reach + 1 - phase / this.up;
        const window = Math.abs(x) >= this.reach ? 0 : 0.42 + 0.5 * Math.cos(Math.PI * x / this.reach) + 0.08 * Math.cos(2 * Math.PI * x / this.reach);
        taps[index] = window * (x ? Math.sin(Math.PI * x * cutoff) / (Math.PI * x) : cutoff);
        sum += taps[index]!;
      }
      return taps.map((tap) => tap / sum);
    });
    this.history = new Float32Array(this.reach - 1);
    this.position = (this.reach - 1) * this.up;
  }

  /** The next block at the output rate. */
  push(block: Float32Array): Float32Array {
    const input = new Float32Array(this.history.length + block.length);
    input.set(this.history);
    input.set(block, this.history.length);
    const out = new Float32Array(Math.max(0, Math.ceil(((input.length - this.reach) * this.up - this.position) / this.down)));
    for (let index = 0; index < out.length; index++) {
      const at = Math.floor(this.position / this.up), filter = this.filters[this.position % this.up]!;
      let sum = 0;
      for (let tap = 0; tap < filter.length; tap++) sum += input[at - this.reach + 1 + tap]! * filter[tap]!;
      out[index] = sum;
      this.position += this.down;
    }
    const keepFrom = Math.min(input.length, Math.max(0, Math.floor(this.position / this.up) - this.reach + 1));
    this.history = input.slice(keepFrom);
    this.position -= keepFrom * this.up;
    return out;
  }

  /** What is still inside the filter after the last block. */
  flush() {
    return this.push(new Float32Array(this.reach));
  }
}
