// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Turns speech into text while it is being spoken. The speech model reads whole
// pieces, it does not stream, so the piece still open is sent again and again
// as it grows. Once there is a pause behind it, its words are settled and never
// change again, and the next piece starts in that pause. The page keeps the
// recording; the server gets one piece per request and keeps nothing, so a
// refused or lost request costs only time: the next one carries the same sound.
import { modelSampleRate, normalizeLoudness } from "./audio";
import type { Word } from "./formats";

/** The answer for one piece of 16 kHz mono speech, times in seconds from its start. */
export type Recognize = (samples: Float32Array, signal: AbortSignal) => Promise<Word[]>;
/** The service is full or away; the session tries again with the sound it still has. */
export class ServiceBusy extends Error {}

export type LiveText = {
  /** Words that no longer change, timed from the start of the recording. */
  settled: Word[];
  /** Words the next answer may still change. */
  open: Word[];
};

/** The longest piece while speaking. Every answer reads all of it, so this bounds the wait for new words. */
export const livePieceSeconds = 12;
/** The longest piece once no more sound is coming: more context, fewer cuts. */
export const finalPieceSeconds = 20;
/** Pieces on their way at once when no more sound is coming: one is read while the next ones travel. */
const piecesAhead = 3;
/** Nothing is sent until this much new sound has come. */
const newSoundSeconds = 1;
/** A silence this long can end a piece. */
const pauseSeconds = 0.3;
/** A silence this long at the end of a piece settles everything before it. */
const restSeconds = 0.8;
/** A piece is not cut before this, so the model has a sentence to go by. */
const leastPieceSeconds = 3;
/** Sound that must follow a cut: the last words of a piece are the least certain. */
const tailSeconds = 0.6;
const frameSeconds = 0.02;
/** Below this level (RMS) there is no voice, whatever the microphone. */
const silenceFloor = 0.0004;

/** The level (RMS) of each 20 ms of the samples. */
function levels(samples: Float32Array) {
  const frame = Math.round(modelSampleRate * frameSeconds);
  const out = new Float32Array(Math.floor(samples.length / frame));
  for (let index = 0; index < out.length; index++) {
    let sum = 0;
    for (let at = index * frame; at < (index + 1) * frame; at++) sum += samples[at]! * samples[at]!;
    out[index] = Math.sqrt(sum / frame);
  }
  return out;
}

type Silence = { start: number; end: number };

/** The silences of a piece, in seconds: well below its loud parts for long enough. */
export function silences(samples: Float32Array): Silence[] {
  const level = levels(samples);
  if (!level.length) return [];
  const loud = [...level].sort((a, b) => a - b)[Math.floor(level.length * 0.95)]!;
  // 26 dB below the voice, or below any voice at all.
  const limit = Math.max(silenceFloor, loud / 20);
  const found: Silence[] = [];
  let from = -1;
  for (let index = 0; index <= level.length; index++) {
    if (index < level.length && level[index]! < limit) { if (from < 0) from = index; continue; }
    if (from >= 0 && (index - from) * frameSeconds >= pauseSeconds) found.push({ start: from * frameSeconds, end: index * frameSeconds });
    from = -1;
  }
  return found;
}

/** The middle of the quietest 100 ms between two times, for speech without a pause. */
function quietest(samples: Float32Array, from: number, to: number) {
  const level = levels(samples), span = 5;
  let best = Math.floor(to / frameSeconds), least = Infinity;
  for (let index = Math.floor(from / frameSeconds); index + span <= Math.min(level.length, to / frameSeconds); index++) {
    let sum = 0;
    for (let at = index; at < index + span; at++) sum += level[at]!;
    if (sum < least) { least = sum; best = index + span / 2; }
  }
  return best * frameSeconds;
}

/** Where a piece can end for good, in seconds from its start, or undefined to keep it open. */
export function settlePoint(samples: Float32Array, limitSeconds: number): number | undefined {
  const seconds = samples.length / modelSampleRate;
  const pauses = silences(samples);
  const last = pauses.at(-1);
  if (last && last.start > 0 && seconds - last.end < 0.05 && last.end - last.start >= restSeconds) return last.start + restSeconds / 2;
  const inside = pauses.filter((pause) => pause.start >= leastPieceSeconds && seconds - pause.end >= tailSeconds).at(-1);
  if (inside) return (inside.start + inside.end) / 2;
  if (seconds >= limitSeconds - 0.05) return quietest(samples, limitSeconds / 2, seconds - 1);
  return undefined;
}

/**
 * The piece at one steady level, part by part: Safari on a Mac delivers the first seconds of a
 * recording some 20 dB too quiet (see capture-settling.ts), and one gain for the whole piece
 * would leave the words before the jump behind.
 */
export function steadyLevel(samples: Float32Array): Float32Array {
  const step = Math.round(modelSampleRate * 0.4), count = Math.ceil(samples.length / step);
  if (count < 3) return normalizeLoudness(samples);
  const level = Array.from({ length: count }, (_, index) => {
    const part = samples.subarray(index * step, (index + 1) * step);
    let sum = 0;
    for (const sample of part) sum += sample * sample;
    return Math.sqrt(sum / Math.max(1, part.length));
  });
  const loudest = Math.max(...level);
  if (loudest < silenceFloor) return samples.slice();
  // The loudest neighbour counts, so pauses stay pauses; the room is never raised to a voice.
  const gain = level.map((_, index) => Math.min(30, 0.1 / Math.max(silenceFloor, loudest / 30, level[index]!, level[index - 1] ?? 0, level[index + 1] ?? 0)));
  const out = new Float32Array(samples.length);
  for (let index = 0; index < samples.length; index++) {
    const place = index / step - 0.5, left = Math.max(0, Math.floor(place)), right = Math.min(count - 1, left + 1);
    const share = Math.min(1, Math.max(0, place - left));
    out[index] = Math.max(-1, Math.min(1, samples[index]! * (gain[left]! * (1 - share) + gain[right]! * share)));
  }
  return out;
}

const wait = (milliseconds: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, milliseconds);
  signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
});

/** One recording or file on its way to text. Sound comes in with add(), text out through onText. */
export class LiveSession {
  /** Sound not yet settled, 16 kHz mono. */
  private pending = new Float32Array(modelSampleRate * 60);
  private filled = 0;
  /** Seconds of the recording before `pending`. */
  private offset = 0;
  /** How much of `pending` the last answer covered. */
  private read = 0;
  private settled: Word[] = [];
  private open: Word[] = [];
  private ended = false;
  /** Since when the service refuses or is away; 0 while it answers. */
  private away = 0;
  private wake: (() => void) | undefined;
  private readonly abort = new AbortController();
  /** Resolves with every word once end() was called and the last piece is read; rejects when the service stays away. */
  readonly done: Promise<Word[]>;

  constructor(private readonly recognize: Recognize, private readonly handlers: {
    onText: (text: LiveText) => void;
    /** The service refuses or is away (true), or answers again (false). */
    onWaiting?: (waiting: boolean) => void;
    /** Seconds of sound settled so far, for a file's progress. */
    onProgress?: (seconds: number) => void;
  }, private readonly giveUpAfter = 60) {
    this.done = this.run();
    // A cancelled session has nobody waiting for it.
    this.done.catch(() => {});
  }

  /** Adds 16 kHz mono sound. */
  add(samples: Float32Array) {
    if (this.ended) return;
    if (this.filled + samples.length > this.pending.length) {
      const larger = new Float32Array(Math.max(this.pending.length * 2, this.filled + samples.length));
      larger.set(this.pending.subarray(0, this.filled));
      this.pending = larger;
    }
    this.pending.set(samples, this.filled);
    this.filled += samples.length;
    this.wake?.();
  }

  /** No more sound comes: what is left is read to the end. */
  end() {
    this.ended = true;
    this.wake?.();
  }

  /** Stops at once and keeps nothing. */
  cancel() {
    this.ended = true;
    this.filled = 0;
    this.abort.abort();
    this.wake?.();
  }

  private drop(samples: number) {
    this.pending.copyWithin(0, samples, this.filled);
    this.filled -= samples;
    this.offset += samples / modelSampleRate;
    this.read = 0;
    this.handlers.onProgress?.(this.offset);
  }

  /** Asks until the service answers. While somebody speaks, waiting costs nothing; afterwards it must come to an end. */
  private async ask(piece: Float32Array): Promise<Word[]> {
    const { signal } = this.abort;
    for (;;) {
      try {
        const words = await this.recognize(steadyLevel(piece), signal);
        if (this.away) { this.away = 0; this.handlers.onWaiting?.(false); }
        return words;
      } catch (error) {
        if (signal.aborted || !(error instanceof ServiceBusy)) throw error;
        if (!this.away) { this.away = Date.now(); this.handlers.onWaiting?.(true); }
        if (this.ended && Date.now() - this.away > this.giveUpAfter * 1000) throw error;
        // Not everybody at the same moment.
        await wait(500 + Math.random() * 400, signal);
        signal.throwIfAborted();
        if (!this.ended) throw error;
      }
    }
  }

  /** Reads what is left. Where to cut follows from the sound alone, so the next pieces need not wait for the last answer. */
  private async finish() {
    const { signal } = this.abort;
    if (this.filled <= finalPieceSeconds * modelSampleRate && this.read === this.filled) {
      // The last answer already covered everything that was said.
      this.settled = [...this.settled, ...this.open];
      this.open = [];
      this.drop(this.filled);
      this.handlers.onText({ settled: this.settled, open: this.open });
      return;
    }
    const sound = this.pending.subarray(0, this.filled), before = this.offset, longest = finalPieceSeconds * modelSampleRate;
    const ahead: Array<{ from: number; to: number; words: Promise<Word[]> }> = [];
    let at = 0;
    const next = () => {
      while (at < sound.length) {
        const from = at, last = sound.length - from <= longest, piece = sound.slice(from, from + longest);
        if (levels(piece).reduce((most, level) => Math.max(most, level), 0) < silenceFloor) {
          // Nobody spoke: nothing to send. The last moment stays, a word may be starting in it.
          at = last ? sound.length : from + piece.length - 0.3 * modelSampleRate;
          continue;
        }
        at = last ? sound.length : from + Math.min(piece.length, Math.round(settlePoint(piece, finalPieceSeconds)! * modelSampleRate));
        const words = this.ask(piece);
        // Looked at in its turn; until then its failure is not forgotten, only not yet anybody's.
        words.catch(() => {});
        ahead.push({ from, to: at, words });
        return true;
      }
      return false;
    };
    for (;;) {
      while (ahead.length < piecesAhead && next());
      const first = ahead.shift();
      if (!first) break;
      const words = await first.words, start = before + first.from / modelSampleRate, border = before + first.to / modelSampleRate;
      signal.throwIfAborted();
      const timed = words.map((word) => ({ text: word.text, start: word.start + start, end: word.end + start }));
      this.settled = [...this.settled, ...first.to === sound.length ? timed : timed.filter((word) => word.start < border)];
      this.open = [];
      this.offset = border;
      this.handlers.onProgress?.(this.offset);
      this.handlers.onText({ settled: this.settled, open: this.open });
    }
    if (this.open.length) { this.open = []; this.handlers.onText({ settled: this.settled, open: this.open }); }
    this.filled = 0;
  }

  private async run(): Promise<Word[]> {
    const { signal } = this.abort;
    while (!signal.aborted) {
      if (this.ended) {
        if (this.filled) await this.finish();
        break;
      }
      if (this.filled - this.read < newSoundSeconds * modelSampleRate) {
        await new Promise<void>((resolve) => { this.wake = resolve; });
        this.wake = undefined;
        continue;
      }
      // After a wait for the service there is more than one piece; then longer ones catch up faster.
      const limit = this.filled > livePieceSeconds * 1.5 * modelSampleRate ? finalPieceSeconds : livePieceSeconds;
      const piece = this.pending.slice(0, Math.min(this.filled, limit * modelSampleRate));
      const loudest = levels(piece).reduce((most, level) => Math.max(most, level), 0);
      if (loudest < silenceFloor) {
        // Nobody spoke: nothing to send. The last moment stays, a word may be starting in it.
        this.read = piece.length;
        const keep = 0.3 * modelSampleRate;
        if (piece.length > keep) { const all = piece.length - keep; this.drop(all); this.read = keep; }
        continue;
      }
      let words: Word[];
      try {
        words = await this.ask(piece);
      } catch (error) {
        if (signal.aborted) break;
        // By now there is more to send than this piece.
        if (error instanceof ServiceBusy && !this.ended) continue;
        throw error;
      }
      if (signal.aborted) break;
      this.read = piece.length;
      const cut = settlePoint(piece, limit);
      const timed = words.map((word) => ({ text: word.text, start: word.start + this.offset, end: word.end + this.offset }));
      if (cut === undefined) {
        this.open = timed;
      } else {
        const border = cut + this.offset;
        this.settled = [...this.settled, ...timed.filter((word) => word.start < border)];
        this.open = timed.filter((word) => word.start >= border);
        this.drop(Math.min(piece.length, Math.round(cut * modelSampleRate)));
      }
      this.handlers.onText({ settled: this.settled, open: this.open });
    }
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
    return this.settled;
  }
}
