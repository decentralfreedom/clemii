// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import type { Word } from "./formats";
import { paragraphs, plainText, rename, subtitles, timedText, type People } from "./transcript";

const say = (text: string, start = 0): Word[] => text.split(" ").map((word, index) => ({ text: word, start: start + index, end: start + index + 0.8 }));
const words = say("Kommst du? Ja. Gern. Schön.");
const people: People = { of: [0, 0, 1, 1, 0], names: ["Person 1", "Jana"] };

describe("a transcript", () => {
  test("gets a time about every ten seconds, at the end of a sentence", () => {
    expect(paragraphs(say("eins zwei drei vier fünf sechs sieben acht. neun zehn elf. zwölf")).map((part) => part.words[0]!.start)).toEqual([0, 11]);
    expect(paragraphs(say(Array(30).fill("wort").join(" ")))).toHaveLength(1);
  });
  test("names people where they change, in every form it is saved in", () => {
    expect(plainText(words, people)).toBe("Person 1: Kommst du?\n\nJana: Ja. Gern.\n\nPerson 1: Schön.");
    expect(timedText(words, people)).toBe("[00:00] Person 1: Kommst du?\n\n[00:02] Jana: Ja. Gern.\n\n[00:04] Person 1: Schön.");
    expect(subtitles(words, people)).toContain("00:00:02,000 --> 00:00:03,800\nJana: Ja. Gern.");
  });
  test("reads the same as ever while nobody is told apart", () => {
    expect(plainText(words)).toBe("Kommst du? Ja. Gern. Schön.");
    expect(timedText(words)).toBe("[00:00] Kommst du? Ja. Gern. Schön.");
  });
  test("renames a person, and joins two by giving them one name", () => {
    expect(rename(people, 0, "Ali").names).toEqual(["Ali", "Jana"]);
    expect(rename(people, 0, "Jana").of).toEqual([1, 1, 1, 1, 1]);
  });
});
