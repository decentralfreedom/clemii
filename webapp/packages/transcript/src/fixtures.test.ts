// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The same cases run against the Mac app's Swift version (macos/Packages/ClemiiMeetings), so a
// meeting edited in one place means the same in the other. A change of the rules changes the cases.
import { expect, test } from "bun:test";
import cases from "../fixtures/cases.json";
import { append, assignPeople, read, rename, retime, turnsOf, type TranscriptDocument, type Turn } from "./document.ts";
import { toMarkdown, toPlainText, toSubtitles, toTimedText } from "./export.ts";

/** Ids of new blocks are random. */
const bare = (document: TranscriptDocument) => ({ ...document, blocks: document.blocks.map(({ id: _id, ...block }) => block) });
const document = (value: unknown) => read(JSON.stringify(value));

test("corrections", () => { for (const item of cases.retime) expect(retime(item.before, item.text)).toEqual(item.after); });
test("turns", () => expect(turnsOf(cases.turnsOf.words).map((turn) => turn.words)).toEqual((cases.turnsOf.turns as Turn[]).map((turn) => turn.words)));
test("recording on", () => expect(bare(append(document(cases.append.document), cases.append.words, cases.append.seconds))).toEqual(bare(document(cases.append.after))));
test("people", () => expect(bare(assignPeople(document(cases.assignPeople.document), cases.assignPeople.who, cases.assignPeople.names))).toEqual(bare(document(cases.assignPeople.after))));
test("names", () => { for (const item of cases.rename) expect(rename(document(item.document), item.person, item.name)).toEqual(document(item.after)); });
test("files", () => {
  for (const item of cases.export) {
    const from = document(item.document);
    expect([toMarkdown(from), toPlainText(from), toTimedText(from), toSubtitles(from)]).toEqual([item.markdown, item.plain, item.timed, item.subtitles]);
  }
});
test("a file from a newer clemii is refused, not half read", () => {
  expect(() => document({ ...cases.append.document, version: 2 })).toThrow("newer");
  expect(() => document({ ...cases.append.document, blocks: [{ id: "x", type: "table" }] })).toThrow("newer");
});
