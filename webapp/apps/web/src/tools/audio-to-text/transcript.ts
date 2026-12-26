// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Timed words, and who said them, as something to read and to save.
import { clockTime, cueWords, toSrt, type Cue, type Word } from "./formats";

/** Who said each word (an index into `names`). Two people with the same name are one. */
export type People = { of: number[]; names: string[] };
export type Part = { from: number; words: Word[]; person: number | undefined };

/** A paragraph gets a new time after this long, at the end of a sentence. */
const paragraphSeconds = 10;

/** Words as paragraphs: a new one for a new person, after a pause, and every few sentences. */
export function paragraphs(words: Word[], people?: People): Part[] {
  const out: Part[] = [];
  words.forEach((word, index) => {
    const before = words[index - 1], current = out.at(-1), person = people?.of[index];
    const ended = before && /[.!?…]["')\]]?$/.test(before.text);
    if (!current || current.person !== person || (ended && (word.start - before.end > 1.2 || word.end - current.words[0]!.start > paragraphSeconds))) out.push({ from: index, words: [word], person });
    else current.words.push(word);
  });
  return out;
}

const spoken = (part: Part) => part.words.map((word) => word.text).join(" ");

/** The text to paste somewhere: a name where the person changes, no times. */
export function plainText(words: Word[], people?: People) {
  let last: number | undefined;
  return paragraphs(words, people).map((part) => {
    const name = part.person !== undefined && part.person !== last ? `${people!.names[part.person]}: ` : "";
    last = part.person;
    return name + spoken(part);
  }).join("\n\n");
}

/** Every paragraph with its time and, where known, its person: [00:12] Jana: ... */
export const timedText = (words: Word[], people?: People) =>
  paragraphs(words, people).map((part) => `[${clockTime(part.words[0]!.start)}] ${part.person === undefined ? "" : `${people!.names[part.person]}: `}${spoken(part)}`).join("\n\n");

/** Subtitles. No cue holds two people; the first of each person's cues names them. */
export function subtitles(words: Word[], people?: People) {
  if (!people) return toSrt(cueWords(words));
  const cues: Cue[] = [];
  for (let start = 0, end; start < words.length; start = end) {
    end = start + 1;
    while (end < words.length && people.of[end] === people.of[start]) end++;
    const [first, ...rest] = cueWords(words.slice(start, end));
    cues.push({ ...first!, text: `${people.names[people.of[start]!]}: ${first!.text}` }, ...rest);
  }
  return toSrt(cues);
}

/** Gives a person a name. A name somebody else has already makes the two one person. */
export function rename(people: People, person: number, name: string): People {
  const same = people.names.findIndex((other, index) => index !== person && other === name && people.of.includes(index));
  if (same >= 0) return { ...people, of: people.of.map((who) => who === person ? same : who) };
  return { ...people, names: people.names.map((other, index) => index === person ? name : other) };
}
