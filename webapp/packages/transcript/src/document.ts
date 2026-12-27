// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A recording as a document people can change. What was said is a list of turns whose words keep
// their times, also after a correction; notes stand between them. The website and the Mac app
// store this same shape, so it has a version and holds nothing but plain data.

export type Word = { text: string; start: number; end: number };

/** What somebody said without a break. `person` is a key of `people`; unknown until voices are told apart. */
export type Turn = { id: string; type: "turn"; person?: string; words: Word[] };
export type Note = { id: string; type: "heading"; text: string } | { id: string; type: "text"; text: string }
  | { id: string; type: "bullet"; text: string } | { id: string; type: "todo"; text: string; done: boolean };
export type Block = Turn | Note;

export type TranscriptDocument = {
  version: 1;
  id: string;
  title: string;
  /** When it was recorded or opened, as an ISO time. */
  created: string;
  /** How long the sound is. */
  seconds: number;
  /** Names by key. A key never changes, so a rename touches one place. */
  people: Record<string, string>;
  blocks: Block[];
};

/** Reads a saved document. One written by a newer clemii is refused, so nothing in it gets lost on saving. */
export function read(json: string): TranscriptDocument {
  const document = JSON.parse(json) as TranscriptDocument;
  const known = ["turn", "heading", "text", "bullet", "todo"];
  if (document.version !== 1 || !document.blocks.every((block) => known.includes(block.type))) throw new Error("This recording was saved by a newer clemii.");
  return document;
}

export const newId = () => crypto.randomUUID().slice(0, 8);
const ended = (word: Word) => /[.!?…]["')\]]?$/.test(word.text);

/** A turn gets a new time after this long, at the end of a sentence. */
const turnSeconds = 10;

/** Words as turns: a new one for a new person, after a pause, and every few sentences. */
export function turnsOf(words: Word[], people?: Array<string | undefined>): Turn[] {
  const out: Turn[] = [];
  words.forEach((word, index) => {
    const before = words[index - 1], current = out.at(-1), person = people?.[index];
    if (!current || current.person !== person || (before && ended(before) && (word.start - before.end > 1.2 || word.end - current.words[0]!.start > turnSeconds))) {
      out.push({ id: newId(), type: "turn", ...(person === undefined ? {} : { person }), words: [word] });
    } else current.words.push(word);
  });
  return out;
}

export function newDocument(words: Word[], title: string, seconds: number, created = new Date()): TranscriptDocument {
  return { version: 1, id: crypto.randomUUID(), title, created: created.toISOString(), seconds, people: {}, blocks: turnsOf(words) };
}

/** More was recorded: it goes to the end, and nothing that was changed before is touched. */
export function append(document: TranscriptDocument, words: Word[], seconds: number): TranscriptDocument {
  const shifted = words.map((word) => ({ ...word, start: word.start + document.seconds, end: word.end + document.seconds }));
  return { ...document, seconds: document.seconds + seconds, blocks: [...document.blocks, ...turnsOf(shifted)] };
}

export const wordsOf = (document: TranscriptDocument) => document.blocks.flatMap((block) => block.type === "turn" ? block.words : []);

/**
 * Gives every word its person; `who` answers for the words of the document in order. A turn in which
 * the person changes is split there. Corrections and notes stay as they are, and so do names.
 */
export function assignPeople(document: TranscriptDocument, who: string[], names: Record<string, string>): TranscriptDocument {
  let at = 0;
  const blocks = document.blocks.flatMap((block): Block[] => {
    if (block.type !== "turn") return [block];
    const parts: Turn[] = [];
    for (const word of block.words) {
      const person = who[at++]!, current = parts.at(-1);
      if (current?.person === person) current.words.push(word);
      else parts.push({ id: parts.length ? newId() : block.id, type: "turn", person, words: [word] });
    }
    return parts;
  });
  return { ...document, blocks, people: { ...names, ...Object.fromEntries(Object.entries(document.people).filter(([key]) => key in names)) } };
}

/** Gives a person a name. A name somebody else has already makes the two one person. */
export function rename(document: TranscriptDocument, person: string, name: string): TranscriptDocument {
  const same = Object.keys(document.people).find((other) => other !== person && document.people[other] === name);
  if (same === undefined) return { ...document, people: { ...document.people, [person]: name } };
  const { [person]: _gone, ...people } = document.people;
  return { ...document, people, blocks: document.blocks.map((block) => block.type === "turn" && block.person === person ? { ...block, person: same } : block) };
}

/**
 * The words of a turn after its text was changed. Words that are still there keep their time; the
 * ones between two of them share the time that was between them, so the needle never jumps back.
 */
export function retime(before: Word[], text: string): Word[] {
  const next = text.split(/\s+/).filter(Boolean);
  if (!before.length || !next.length) return [];
  // The same start and end is the usual case: one word was corrected.
  let head = 0, tail = 0;
  while (head < before.length && head < next.length && before[head]!.text === next[head]) head++;
  while (tail < before.length - head && tail < next.length - head && before[before.length - 1 - tail]!.text === next[next.length - 1 - tail]) tail++;
  const old = before.slice(head, before.length - tail), fresh = next.slice(head, next.length - tail);
  // The longest run of words both have, in order.
  const table = Array.from({ length: old.length + 1 }, () => new Uint16Array(fresh.length + 1));
  for (let row = old.length - 1; row >= 0; row--) for (let column = fresh.length - 1; column >= 0; column--) {
    table[row]![column] = old[row]!.text === fresh[column] ? table[row + 1]![column + 1]! + 1 : Math.max(table[row + 1]![column]!, table[row]![column + 1]!);
  }
  const middle: Word[] = [];
  const first = before[0]!.start, last = before.at(-1)!.end;
  /** Spreads new words over the time of the old ones they replace, longer words longer. */
  const fill = (texts: string[], from: number, to: number, gone: Word[]) => {
    if (!texts.length) return;
    const start = gone[0]?.start ?? from, end = Math.max(start, gone.at(-1)?.end ?? to);
    const letters = texts.reduce((sum, item) => sum + item.length, 0);
    let at = start;
    for (const item of texts) { const until = at + (end - start) * item.length / letters; middle.push({ text: item, start: at, end: until }); at = until; }
  };
  let row = 0, column = 0, oldFrom = 0, freshFrom = 0;
  const between = () => fill(fresh.slice(freshFrom, column), middle.at(-1)?.end ?? before[head - 1]?.end ?? first, old[row]?.start ?? before[before.length - tail]?.start ?? last, old.slice(oldFrom, row));
  while (row < old.length && column < fresh.length) {
    if (old[row]!.text === fresh[column]) {
      between();
      middle.push(old[row]!);
      oldFrom = ++row;
      freshFrom = ++column;
    } else if (table[row + 1]![column]! >= table[row]![column + 1]!) row++;
    else column++;
  }
  row = old.length;
  column = fresh.length;
  between();
  return [...before.slice(0, head), ...middle, ...before.slice(before.length - tail)];
}
