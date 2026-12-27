// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { append, assignPeople, newDocument, rename, retime, turnsOf, wordsOf, type Word } from "./document.ts";
import { toMarkdown, toPlainText, toSubtitles, toTimedText } from "./export.ts";

/** One word every half second. */
const say = (text: string, from = 0): Word[] => text.split(" ").map((word, index) => ({ text: word, start: from + index / 2, end: from + index / 2 + 0.4 }));
const texts = (words: Word[]) => words.map((word) => word.text).join(" ");
const inOrder = (words: Word[]) => words.every((word, index) => word.end >= word.start && (!index || word.start >= words[index - 1]!.start));

describe("times after a correction", () => {
  const before = say("Wir treffen uns am Doners tag um neun");
  test("untouched words keep theirs, the corrected one takes the place of what it replaces", () => {
    const after = retime(before, "Wir treffen uns am Donnerstag um neun");
    expect(texts(after)).toBe("Wir treffen uns am Donnerstag um neun");
    expect(after[4]).toEqual({ text: "Donnerstag", start: before[4]!.start, end: before[5]!.end });
    expect(after.at(-1)).toEqual(before.at(-1)!);
  });
  test("added words fit between their neighbours, removed ones leave no trace", () => {
    const more = retime(before, "Wir alle treffen uns am Doners tag um neun Uhr");
    expect(texts(more)).toBe("Wir alle treffen uns am Doners tag um neun Uhr");
    expect(more[1]!.start).toBeGreaterThanOrEqual(before[0]!.end);
    expect(more[1]!.end).toBeLessThanOrEqual(before[1]!.start);
    expect(inOrder(more)).toBe(true);
    expect(retime(before, "Wir neun")).toEqual([before[0]!, before.at(-1)!]);
    expect(retime(before, "  ")).toEqual([]);
  });
  test("a turn written anew stays within its time", () => {
    const anew = retime(before, "Etwas ganz anderes steht hier");
    expect(anew[0]!.start).toBe(before[0]!.start);
    expect(anew.at(-1)!.end).toBeCloseTo(before.at(-1)!.end);
    expect(inOrder(anew)).toBe(true);
  });
  test("many changes at once keep the order and the text", () => {
    const words = say(Array.from({ length: 200 }, (_, index) => `w${index}`).join(" "));
    const changed = words.flatMap((word, index) => index % 7 === 0 ? [] : index % 5 === 0 ? [`${word.text}x`, "neu"] : [word.text]).join(" ");
    const after = retime(words, changed);
    expect(texts(after)).toBe(changed);
    expect(inOrder(after)).toBe(true);
  });
});

describe("the document", () => {
  const words = [...say("Wir starten am Freitag."), ...say("Der Text fehlt noch.", 4)];
  test("begins with turns and loses no word", () => {
    const document = newDocument(words, "Montag", 7);
    expect(document.blocks.length).toBe(2);
    expect(wordsOf(document)).toEqual(words);
    expect(turnsOf([])).toEqual([]);
  });
  test("recording on adds to the end and leaves corrections and notes alone", () => {
    const document = newDocument(words, "Montag", 7);
    const edited = { ...document, blocks: [{ id: "n", type: "heading" as const, text: "Plan" }, ...document.blocks] };
    const longer = append(edited, say("Noch etwas."), 2);
    expect(longer.blocks.slice(0, 3)).toEqual(edited.blocks);
    expect(wordsOf(longer).at(-1)!.start).toBe(7.5);
    expect(longer.seconds).toBe(9);
  });
  test("people split a turn where the voice changes; notes and names given before stay", () => {
    const one = newDocument(say("Fertig? Ja."), "Kurz", 2);
    const noted = { ...one, people: { a: "Jana" }, blocks: [...one.blocks, { id: "n", type: "todo" as const, text: "Anrufen", done: false }] };
    const told = assignPeople(noted, ["a", "b"], { a: "Person 1", b: "Person 2" });
    expect(told.blocks.map((block) => block.type === "turn" ? block.person : block.type)).toEqual(["a", "b", "todo"]);
    expect(told.people).toEqual({ a: "Jana", b: "Person 2" });
    const merged = rename(told, "b", "Jana");
    expect(merged.people).toEqual({ a: "Jana" });
    expect(merged.blocks.slice(0, 2).every((block) => block.type === "turn" && block.person === "a")).toBe(true);
  });
});

describe("files", () => {
  const document = {
    ...assignPeople(newDocument([...say("Wir starten am Freitag."), ...say("Gut.", 4)], "Plan *neu*", 6), ["a", "a", "a", "a", "b"], { a: "Jana", b: "Emre" }),
  };
  document.blocks.splice(1, 0, { id: "1", type: "heading", text: "Aufgaben" }, { id: "2", type: "todo", text: "Text schreiben", done: true }, { id: "3", type: "bullet", text: "# keine Überschrift" });
  test("plain and timed text carry names, notes and tasks", () => {
    expect(toPlainText(document)).toBe("Jana: Wir starten am Freitag.\n\nAufgaben\n\n[x] Text schreiben\n- # keine Überschrift\n\nEmre: Gut.\n");
    expect(toTimedText(document)).toContain("[00:04] Emre: Gut.");
  });
  test("Markdown is readable anywhere and never misreads the text", () => {
    expect(toMarkdown(document)).toBe("# Plan \\*neu\\*\n\n**Jana** 00:00\n\nWir starten am Freitag.\n\n## Aufgaben\n\n- [x] Text schreiben\n- \\# keine Überschrift\n\n**Emre** 00:04\n\nGut.\n");
  });
  test("subtitles name who begins to speak and leave notes out", () => {
    expect(toSubtitles(document)).toBe("1\n00:00:00,000 --> 00:00:01,900\nJana: Wir starten am Freitag.\n\n2\n00:00:04,000 --> 00:00:04,400\nEmre: Gut.\n");
  });
});
