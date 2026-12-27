// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The document as the files people save. Everything comes from what is on the page, corrections and
// notes included.
import type { Block, TranscriptDocument, Turn, Word } from "./document.ts";

export type Cue = { start: number; end: number; text: string };

/** 83.5 seconds as 01:23, or 1:01:23 past an hour. */
export function clockTime(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600), minutes = Math.floor((whole % 3600) / 60), rest = whole % 60;
  const two = (value: number) => String(value).padStart(2, "0");
  return hours ? `${hours}:${two(minutes)}:${two(rest)}` : `${two(minutes)}:${two(rest)}`;
}

const spoken = (turn: Turn) => turn.words.map((word) => word.text).join(" ");

/** Blocks as paragraphs; `turn` writes what somebody said, told whether somebody else spoke before. */
function lines(document: TranscriptDocument, turn: (block: Turn, name: string | undefined, changed: boolean) => string, note: (block: Exclude<Block, Turn>) => string) {
  let last: string | undefined, out = "", list = false;
  for (const block of document.blocks) {
    const item = block.type === "bullet" || block.type === "todo";
    const text = block.type === "turn" ? turn(block, block.person === undefined ? undefined : document.people[block.person], block.person !== last) : note(block);
    if (block.type === "turn") last = block.person;
    if (!text.trim()) continue;
    out += `${out && (item && list ? "\n" : "\n\n")}${text}`;
    list = item;
  }
  return `${out}\n`;
}

const plainNote = (block: Exclude<Block, Turn>) => block.type === "bullet" ? `- ${block.text}` : block.type === "todo" ? `[${block.done ? "x" : " "}] ${block.text}` : block.text;

/** The text to paste somewhere: a name where the person changes, no times. */
export const toPlainText = (document: TranscriptDocument) =>
  lines(document, (turn, name, changed) => `${name && changed ? `${name}: ` : ""}${spoken(turn)}`, plainNote);

/** Every turn with its time and, where known, its person: [00:12] Jana: ... */
export const toTimedText = (document: TranscriptDocument) =>
  lines(document, (turn, name) => turn.words.length ? `[${clockTime(turn.words[0]!.start)}] ${name ? `${name}: ` : ""}${spoken(turn)}` : "", plainNote);

/** Characters that would start formatting in Markdown. */
const escape = (text: string) => text.replace(/([\\`*_[\]<>])/g, "\\$1").replace(/^(\s*)(#{1,6}\s|[-+]\s|>)/, "$1\\$2").replace(/^(\s*\d+)([.)]\s)/, "$1\\$2");

/** For Notion, Obsidian, a repository: title, names, times, notes and tasks. */
export function toMarkdown(document: TranscriptDocument) {
  return `# ${escape(document.title)}\n\n${lines(document, (turn, name, changed) => {
    if (!turn.words.length) return "";
    const time = clockTime(turn.words[0]!.start);
    return `${name && changed ? `**${escape(name)}** ${time}\n\n` : name ? "" : `${time}\n\n`}${escape(spoken(turn))}`;
  }, (block) => block.type === "heading" ? `## ${escape(block.text)}` : block.type === "text" ? escape(block.text)
    : block.type === "bullet" ? `- ${escape(block.text)}` : `- [${block.done ? "x" : " "}] ${escape(block.text)}`)}`;
}

/**
 * Words grouped into cues that read well as subtitles: a cue ends at a
 * sentence's end after a pause, at any longer pause, or when it gets long.
 */
export function cueWords(words: Word[], maxSeconds = 7, maxCharacters = 84): Cue[] {
  const cues: Cue[] = [];
  let current: Word[] = [], length = 0;
  const flush = () => {
    if (!current.length) return;
    cues.push({ start: current[0]!.start, end: current.at(-1)!.end, text: current.map((word) => word.text).join(" ") });
    current = [];
    length = 0;
  };
  for (const word of words) {
    const previous = current.at(-1);
    if (previous) {
      const pause = word.start - previous.end, sentenceEnd = /[.!?…]["')\]]?$/.test(previous.text);
      const tooLong = word.end - current[0]!.start > maxSeconds || length + word.text.length > maxCharacters;
      if ((sentenceEnd && (pause > 0.25 || tooLong || current.length > 3)) || pause > 1.2 || tooLong) flush();
    }
    current.push(word);
    length += word.text.length + 1;
  }
  flush();
  return cues;
}

/** SubRip's 00:01:23,500. */
function srtTime(seconds: number) {
  const milliseconds = Math.max(0, Math.round(seconds * 1000));
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(milliseconds / 3_600_000), minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  return `${two(hours)}:${two(minutes)}:${two(Math.floor((milliseconds % 60_000) / 1000))},${String(milliseconds % 1000).padStart(3, "0")}`;
}

/** Subtitles. No cue holds two people; the first after a change names who speaks. */
export function toSubtitles(document: TranscriptDocument) {
  const cues: Cue[] = [];
  let run: Word[] = [], person: string | undefined;
  const flush = () => {
    const [first, ...rest] = cueWords(run), name = person === undefined ? undefined : document.people[person];
    if (first) cues.push(name ? { ...first, text: `${name}: ${first.text}` } : first, ...rest);
    run = [];
  };
  for (const block of document.blocks) {
    if (block.type !== "turn") continue;
    if (block.person !== person) { flush(); person = block.person; }
    run.push(...block.words);
  }
  flush();
  return cues.map((cue, index) => `${index + 1}\n${srtTime(cue.start)} --> ${srtTime(Math.max(cue.end, cue.start + 0.3))}\n${cue.text}\n`).join("\n");
}
