// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Timed words into readable cues, and cues into the files people save.

export type Word = { text: string; start: number; end: number };
export type Cue = { start: number; end: number; text: string };

/**
 * Words grouped into cues that read well as subtitles: a cue ends at a
 * sentence's end after a pause, at any longer pause, or when it gets long.
 */
export function cueWords(words: Word[], maxSeconds = 7, maxCharacters = 84): Cue[] {
  const cues: Cue[] = [];
  let current: Word[] = [];
  const flush = () => {
    if (!current.length) return;
    cues.push({ start: current[0]!.start, end: current.at(-1)!.end, text: current.map((word) => word.text).join(" ") });
    current = [];
  };
  for (const word of words) {
    const previous = current.at(-1);
    if (previous) {
      const pause = word.start - previous.end;
      const sentenceEnd = /[.!?…]["')\]]?$/.test(previous.text);
      const length = current.reduce((sum, item) => sum + item.text.length + 1, 0) + word.text.length;
      const tooLong = word.end - current[0]!.start > maxSeconds || length > maxCharacters;
      if ((sentenceEnd && (pause > 0.25 || tooLong || current.length > 3)) || pause > 1.2 || tooLong) flush();
    }
    current.push(word);
  }
  flush();
  return cues;
}

/** 83.5 seconds as 01:23, or 1:01:23 past an hour. */
export function clockTime(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600), minutes = Math.floor((whole % 3600) / 60), rest = whole % 60;
  const two = (value: number) => String(value).padStart(2, "0");
  return hours ? `${hours}:${two(minutes)}:${two(rest)}` : `${two(minutes)}:${two(rest)}`;
}

/** SubRip's 00:01:23,500. */
function srtTime(seconds: number) {
  const milliseconds = Math.max(0, Math.round(seconds * 1000));
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(milliseconds / 3_600_000), minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  const rest = Math.floor((milliseconds % 60_000) / 1000), fraction = milliseconds % 1000;
  return `${two(hours)}:${two(minutes)}:${two(rest)},${String(fraction).padStart(3, "0")}`;
}

/** The transcript as plain text, one cue per line. */
export function toPlainText(cues: Cue[]) {
  return cues.map((cue) => cue.text).join("\n") + (cues.length ? "\n" : "");
}

/** The transcript as SubRip subtitles. */
export function toSrt(cues: Cue[]) {
  return cues.map((cue, index) => `${index + 1}\n${srtTime(cue.start)} --> ${srtTime(Math.max(cue.end, cue.start + 0.3))}\n${cue.text}\n`).join("\n");
}
