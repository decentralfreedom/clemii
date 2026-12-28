// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Finding a meeting by anything in it. Every word that was typed must be there, in any order and
// inside longer words too; capitals and accents do not matter. clemii for Mac finds the same way.
import type { TranscriptDocument } from "@clemii/transcript";

/** The text without capitals and accents, and for each of its letters the place in the original. */
function fold(text: string) {
  let folded = "";
  const at: number[] = [];
  for (let index = 0; index < text.length;) {
    const letter = String.fromCodePoint(text.codePointAt(index)!);
    const plain = letter.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    for (let part = 0; part < plain.length; part++) at.push(index);
    folded += plain;
    index += letter.length;
  }
  at.push(text.length);
  return { folded, at };
}

export const wordsOfSearch = (wanted: string) => [...new Set(fold(wanted).folded.split(/\s+/).filter(Boolean))];

/** Where the words stand in a text, as places in the text itself. */
export function placesOf(words: string[], text: string): { from: number; to: number }[] {
  const { folded, at } = fold(text), places: { from: number; to: number }[] = [];
  for (const word of words) for (let index = folded.indexOf(word); index >= 0; index = folded.indexOf(word, index + word.length)) places.push({ from: at[index]!, to: at[index + word.length]! });
  return places.sort((a, b) => a.from - b.from);
}

type Part = { block?: string; text: string; folded: string };
const known = new WeakMap<TranscriptDocument, Part[]>();
/** Documents never change, a correction makes a new one: so each is read once. */
function partsOf(document: TranscriptDocument): Part[] {
  let parts = known.get(document);
  if (!parts) {
    const about = [document.title, ...Object.values(document.people), ...["en", "de"].map((language) => new Date(document.created).toLocaleDateString(language, { weekday: "long", day: "numeric", month: "long", year: "numeric" }))].join("\n");
    parts = [{ text: about }, ...document.blocks.map((block) => ({ block: block.id, text: block.type === "turn" ? block.words.map(({ text }) => text).join(" ") : block.text }))]
      .map((part) => ({ ...part, folded: fold(part.text).folded }));
    known.set(document, parts);
  }
  return parts;
}

export type Found = {
  /** The passage that has most of the words, unless they stand only in the title, the names or the date. */
  block?: string;
  /** What stands there, from the found word on. */
  before: string; hit: string; after: string;
};

/** Undefined when a word is missing. */
export function find(words: string[], document: TranscriptDocument): Found | undefined {
  const parts = partsOf(document);
  if (!words.every((word) => parts.some(({ folded }) => folded.includes(word)))) return undefined;
  let best: Part | undefined, most = 0;
  for (const part of parts.slice(1)) {
    const count = words.filter((word) => part.folded.includes(word)).length;
    if (count > most) [best, most] = [part, count];
  }
  if (!best) return { before: "", hit: "", after: "" };
  // The longest word says most about the passage.
  const word = words.filter((item) => best.folded.includes(item)).sort((a, b) => b.length - a.length)[0]!;
  const { from, to } = placesOf([word], best.text)[0]!;
  // From the found word on; near the end of a passage from a few words before it.
  let start = from;
  do start = start > 1 ? best.text.lastIndexOf(" ", start - 2) + 1 : 0; while (start > 0 && best.text.length - start < 32);
  return { block: best.block, before: (start ? "…" : "") + best.text.slice(start, from), hit: best.text.slice(from, to), after: best.text.slice(to, to + 80) };
}
