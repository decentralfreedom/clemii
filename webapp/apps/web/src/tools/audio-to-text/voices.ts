// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Who said which word. The server looks at ten seconds at a time and describes each voice it finds
// there; here the same voices are found again across the whole recording. The descriptions tell
// voices apart, not whose they are, and they are gone once the words have their person.
import { modelSampleRate } from "./audio";
import type { Word } from "./formats";
import { ServiceBusy } from "./live-session";

/** One voice within one window of a piece: its turns, the seconds it speaks alone, and what it sounds like. */
export type PieceVoice = { window: number; turns: Array<[number, number]>; alone: number; voice: number[] | null };
/** The same, timed on the whole recording; `piece` counts the windows of all of it. */
export type LocalVoice = Omit<PieceVoice, "window"> & { piece: number };
export type FindVoices = (samples: Float32Array, signal: AbortSignal) => Promise<PieceVoice[]>;

export const voicePieceSeconds = 20;
/** Pieces on their way at once. */
const piecesAhead = 3;
/** How alike two groups must sound to be one person (cosine), measured on 15 meetings. */
const alike = 0.55;
/** A voice heard alone for less than this does not start a group; it joins the nearest one. */
const anchorSeconds = 0.8;
/**
 * A person speaks at least this long in total, so a stray sound does not become somebody: 3% of
 * what is said up to 4 seconds, and in long recordings 0.8% up to 15. Somebody too many is easily
 * joined by name in the text; somebody left out cannot be brought back. Chosen on ten minutes each
 * of 15 meetings and on 18 whole ones (benchmarks/speakers).
 */
const leastPerson = (said: number) => Math.max(1.5, Math.min(4, said * 0.03), Math.min(15, said * 0.008));

/** A change of person shorter than this, inside a sentence, is not believed. */
const slipSeconds = 1;

/** Sends the recording piece by piece. A busy server is asked again; nothing is lost by waiting. */
export async function hearVoices(samples: Float32Array, find: FindVoices, signal: AbortSignal, onProgress?: (share: number) => void): Promise<LocalVoice[]> {
  const step = voicePieceSeconds * modelSampleRate, count = Math.ceil(samples.length / step), out: LocalVoice[][] = [];
  let next = 0, heard = 0;
  const work = async () => {
    for (let piece = next++; piece < count; piece = next++) {
      const from = piece * step, part = samples.subarray(from, from + step);
      // Less than half a second says nothing about a voice.
      if (part.length < modelSampleRate / 2) continue;
      for (let attempt = 0; ; attempt++) {
        try {
          const shift = from / modelSampleRate;
          out[piece] = (await find(part, signal)).map(({ window, ...voice }) => ({ ...voice, piece: piece * voicePieceSeconds + window, turns: voice.turns.map(([start, end]) => [start + shift, end + shift]) }));
          break;
        } catch (error) {
          if (!(error instanceof ServiceBusy) || attempt >= 8) throw error;
          await new Promise((resolve) => setTimeout(resolve, Math.min(8000, 500 * 2 ** attempt) * (0.75 + Math.random() / 2)));
          signal.throwIfAborted();
        }
      }
      onProgress?.(++heard / count);
    }
  };
  // One is looked at while the next ones travel.
  await Promise.all(Array.from({ length: piecesAhead }, work));
  return out.flat();
}

const dot = (a: Float64Array, b: ArrayLike<number>) => { let sum = 0; for (let index = 0; index < a.length; index++) sum += a[index]! * b[index]!; return sum; };
const unit = (vector: Float64Array) => { const length = Math.sqrt(dot(vector, vector)) || 1; return vector.map((value) => value / length); };

/**
 * The person behind each voice, or -1 where there is too little to tell. The two most alike groups
 * are joined until none are alike enough. Two voices of one piece that sound different are two
 * people for certain, so their groups never join, however alike the groups become. Two that sound
 * alike are one person the server took for two, as when somebody reads a dialogue aloud.
 */
export function groupVoices(voices: LocalVoice[], threshold = alike): number[] {
  type Group = { sum: Float64Array; mean: Float64Array; seconds: number; members: number[] };
  const groups: Array<Group | undefined> = [];
  voices.forEach((item, index) => {
    if (!item.voice || item.alone < anchorSeconds) return;
    const sum = Float64Array.from(item.voice, (value) => value * item.alone);
    groups.push({ sum, mean: unit(sum), seconds: item.alone, members: [index] });
  });
  const apart = (a: number, b: number) => voices[a]!.piece === voices[b]!.piece && dot(Float64Array.from(voices[a]!.voice!), voices[b]!.voice!) < threshold;
  const near = (a: Group, b: Group) => a.members.some((one) => b.members.some((other) => apart(one, other))) ? -1 : dot(a.mean, b.mean);
  const table = groups.map((a, row) => Float64Array.from(groups, (b, column) => column < row ? near(a!, b!) : -1));
  for (;;) {
    let best = threshold, left = -1, right = -1;
    for (let row = 1; row < groups.length; row++) if (groups[row]) for (let column = 0; column < row; column++) if (groups[column] && table[row]![column]! >= best) { best = table[row]![column]!; left = column; right = row; }
    if (left < 0) break;
    const into = groups[left]!, from = groups[right]!;
    into.sum = into.sum.map((value, index) => value + from.sum[index]!);
    into.mean = unit(into.sum);
    into.seconds += from.seconds;
    into.members.push(...from.members);
    groups[right] = undefined;
    for (let other = 0; other < groups.length; other++) if (other !== left && groups[other]) table[Math.max(other, left)]![Math.min(other, left)] = near(into, groups[other]!);
  }
  const all = groups.filter((group) => group !== undefined);
  const least = leastPerson(all.reduce((sum, group) => sum + group.seconds, 0));
  const people = all.some((group) => group.seconds >= least) ? all.filter((group) => group.seconds >= least) : all;
  return voices.map((item, index) => {
    const own = people.findIndex((group) => group.members.includes(index));
    if (own >= 0 || !item.voice) return own;
    let best = -1, most = -Infinity;
    people.forEach((group, at) => { const like = dot(group.mean, item.voice!); if (like > most) { most = like; best = at; } });
    return best;
  });
}

/**
 * A person for every word, numbered in the order they first speak. A word belongs to whoever
 * speaks for most of it; between turns it stays with the nearest.
 */
export function wordPeople(words: Word[], voices: LocalVoice[], groups: number[]): number[] {
  const turns = voices.flatMap((voice, index) => groups[index]! < 0 ? [] : voice.turns.map(([start, end]) => ({ start, end, person: groups[index]! }))).sort((a, b) => a.start - b.start);
  if (!turns.length) return words.map(() => 0);
  const longest = Math.max(...turns.map((turn) => turn.end - turn.start));
  let from = 0, before = -1;
  const people = words.map((word) => {
    // Turns are sorted by start: those that ended long ago are never looked at again.
    while (from < turns.length - 1 && turns[from]!.start + longest < word.start - 3) from++;
    const share = new Map<number, number>();
    let nearest = before, gap = Infinity;
    for (let at = from; at < turns.length && turns[at]!.start < word.end + 3; at++) {
      const turn = turns[at]!, over = Math.min(turn.end, word.end) - Math.max(turn.start, word.start);
      if (over > 0) share.set(turn.person, (share.get(turn.person) ?? 0) + over);
      else if (-over < gap) { gap = -over; nearest = turn.person; }
    }
    let person = nearest, most = 0;
    // Two at once: whoever was speaking keeps the word.
    for (const [who, seconds] of share) if (seconds > most + 0.01 || (seconds > most - 0.01 && who === before)) { most = seconds; person = who; }
    before = person < 0 ? turns[from]!.person : person;
    return before;
  });
  // A moment given to somebody else in the middle of a sentence is a slip, not an answer.
  for (let start = 0, end; start < people.length; start = end) {
    end = start + 1;
    while (end < people.length && people[end] === people[start]) end++;
    const inside = start > 0 && end < people.length && people[start - 1] === people[end];
    if (inside && words[end - 1]!.end - words[start]!.start < slipSeconds && !/[.!?…]$/.test(words[start - 1]!.text)) for (let at = start; at < end; at++) people[at] = people[end]!;
  }
  const order = new Map<number, number>();
  return people.map((person) => { if (!order.has(person)) order.set(person, order.size); return order.get(person)!; });
}
