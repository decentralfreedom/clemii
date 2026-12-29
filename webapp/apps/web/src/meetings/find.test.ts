// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { newDocument } from "@clemii/transcript";
import { find, placesOf, wordsOfSearch } from "./find";

const say = (text: string, from: number) => text.split(" ").map((word, index) => ({ text: word, start: from + index * 0.3, end: from + index * 0.3 + 0.2 }));
const meeting = newDocument([...say("Guten Morgen zusammen.", 0), ...say("Der Mietvertrag für die Räume läuft im März aus.", 10)], "Büro", 20);
const look = (wanted: string) => find(wordsOfSearch(wanted), meeting);

describe("finding a meeting", () => {
  test("by what was said, without capitals and accents, inside longer words, in any order", () => {
    for (const wanted of ["mietvertrag", "VERTRAG", "raume", "März vertrag", "buro morgen"]) expect(look(wanted)).toBeDefined();
    expect(look("mietvertrag april")).toBeUndefined();
  });
  test("shows the passage from the found word on", () => {
    expect(look("vertrag im")).toMatchObject({ before: "…Miet", hit: "vertrag" });
    expect(look("vertrag im")!.after).toStartWith(" für die Räume");
  });
  test("shows a few words before a word at the end", () => expect(look("aus")).toMatchObject({ before: "…für die Räume läuft im März ", hit: "aus", after: "." }));
  test("a title alone has no passage", () => expect(look("büro")!.block).toBeUndefined());
  test("marks places in the text as it is, also when accents are written as signs of their own", () => {
    const text = "Ko\u0308ln und Köln 👍 KÖLN";
    expect(placesOf(["koln"], text).map(({ from, to }) => text.slice(from, to))).toEqual(["Ko\u0308ln", "Köln", "KÖLN"]);
  });
});
