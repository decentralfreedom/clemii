// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// What a proposed update changes, as a code review shows it: removed and added
// lines with the changed words marked inside them, line numbers on both sides,
// and long unchanged stretches folded away behind "Show N unchanged lines".
// Every removed line shows, so a proposal made from an older copy cannot
// quietly take back an edit.
import { diffLines, diffWordsWithSpace, type Change } from "diff";
import { ChevronsUpDown } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";

type Segment = { text: string; marked: boolean };
type Row =
  | { kind: "same"; old: number; new: number; text: string }
  | { kind: "del"; old: number; segments: Segment[] }
  | { kind: "add"; new: number; segments: Segment[] };

const lines = (text: string) => text.replace(/\n$/, "").split("\n");

/** Splits word changes into the lines of one side, marking the words that side changed. */
function sideLines(words: Change[], side: "removed" | "added"): Segment[][] {
  const result: Segment[][] = [[]];
  for (const word of words) {
    if (side === "removed" ? word.added : word.removed) continue;
    const marked = side === "removed" ? Boolean(word.removed) : Boolean(word.added);
    word.value.split("\n").forEach((piece, index) => {
      if (index > 0) result.push([]);
      if (piece) result.at(-1)!.push({ text: piece, marked });
    });
  }
  if (result.length > 1 && result.at(-1)!.length === 0) result.pop();
  return result;
}

/** The rows of a diff between two texts, with word marks inside paired changes. */
export function diffRows(before: string, after: string) {
  const parts = diffLines(before, after);
  const rows: Row[] = [];
  let oldLine = 1;
  let newLine = 1;
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index]!;
    if (!part.added && !part.removed) {
      for (const text of lines(part.value)) rows.push({ kind: "same", old: oldLine++, new: newLine++, text });
      continue;
    }
    // A removal followed by an addition is one change: mark the words that differ.
    const next = parts[index + 1];
    const removed = part.removed ? part.value : "";
    const added = part.removed && next?.added ? next.value : part.added ? part.value : "";
    if (part.removed && next?.added) index++;
    const words = removed && added ? diffWordsWithSpace(removed, added) : undefined;
    if (removed) {
      const marked = words ? sideLines(words, "removed") : lines(removed).map((text) => [{ text, marked: false }]);
      for (const segments of marked) rows.push({ kind: "del", old: oldLine++, segments });
    }
    if (added) {
      const marked = words ? sideLines(words, "added") : lines(added).map((text) => [{ text, marked: false }]);
      for (const segments of marked) rows.push({ kind: "add", new: newLine++, segments });
    }
  }
  return { rows, added: rows.filter((row) => row.kind === "add").length, removed: rows.filter((row) => row.kind === "del").length };
}

const context = 3;

/** Unchanged runs longer than the context around changes fold into one row. */
function fold(rows: Row[]) {
  const items: Array<{ row: Row } | { folded: Row[]; id: number }> = [];
  let index = 0;
  while (index < rows.length) {
    if (rows[index]!.kind !== "same") { items.push({ row: rows[index]! }); index++; continue; }
    let end = index;
    while (end < rows.length && rows[end]!.kind === "same") end++;
    const run = rows.slice(index, end);
    const lead = index === 0 ? 0 : context;
    const tail = end === rows.length ? 0 : context;
    if (run.length > lead + tail + 1) {
      run.slice(0, lead).forEach((row) => items.push({ row }));
      items.push({ folded: run.slice(lead, run.length - tail), id: index });
      run.slice(run.length - tail).forEach((row) => items.push({ row }));
    } else run.forEach((row) => items.push({ row }));
    index = end;
  }
  return items;
}

const gutter = "w-10 shrink-0 px-2 text-right text-xs leading-6 text-muted-foreground/70 tabular-nums select-none";

function Line({ row }: { row: Row }) {
  const tone = row.kind === "del" ? "bg-red-50 dark:bg-red-950/40" : row.kind === "add" ? "bg-green-50 dark:bg-green-950/40" : "";
  const mark = row.kind === "del" ? "rounded-xs bg-red-200/80 text-red-900 dark:bg-red-800/60 dark:text-red-100" : "rounded-xs bg-green-200/80 text-green-900 dark:bg-green-800/60 dark:text-green-100";
  return (
    <div className={cn("flex min-w-0", tone)} data-diff={row.kind}>
      <span className={gutter}>{row.kind === "add" ? "" : row.old}</span>
      <span className={gutter}>{row.kind === "del" ? "" : row.new}</span>
      <span aria-hidden className={cn("w-5 shrink-0 text-center leading-6 select-none", row.kind === "del" ? "text-red-700 dark:text-red-300" : "text-green-700 dark:text-green-300")}>
        {row.kind === "del" ? "−" : row.kind === "add" ? "+" : ""}
      </span>
      <span className={cn("min-w-0 flex-1 pr-4 leading-6 break-words whitespace-pre-wrap", row.kind === "same" && "text-muted-foreground")}>
        {row.kind === "same" ? row.text || " " : row.segments.length ? row.segments.map((segment, index) => (
          <span key={index} className={segment.marked ? mark : undefined}>{segment.text}</span>
        )) : " "}
        {row.kind !== "same" && <span className="sr-only">{row.kind === "del" ? " (removed)" : " (added)"}</span>}
      </span>
    </div>
  );
}

export function TextDiff({ before, after, label }: { before: string; after: string; label: string }) {
  const { rows } = useMemo(() => diffRows(before, after), [before, after]);
  const items = useMemo(() => fold(rows), [rows]);
  const [open, setOpen] = useState<Set<number>>(new Set());
  return (
    <div role="group" aria-label={label} className="overflow-hidden rounded-lg border border-border font-mono text-[13px]" data-testid="proposal-diff">
      {items.map((item) => "row" in item ? <Line key={`${item.row.kind}${"old" in item.row ? item.row.old : ""}:${"new" in item.row ? item.row.new : ""}`} row={item.row} /> : open.has(item.id)
        ? item.folded.map((row) => <Line key={`same${(row as { old: number }).old}`} row={row} />)
        : (
          <button
            key={`fold${item.id}`} type="button" onClick={() => setOpen((ids) => new Set(ids).add(item.id))}
            className="flex w-full items-center gap-2 border-y border-border/60 bg-muted/60 px-3 py-1 font-sans text-xs font-medium text-muted-foreground first:border-t-0 last:border-b-0 hover:bg-muted hover:text-foreground"
          >
            <ChevronsUpDown className="size-3.5" />Show {item.folded.length} unchanged lines
          </button>
        ))}
    </div>
  );
}

/** One field's change: the old value and the new, with the changed words marked. */
export function FieldDiff({ label, before, after }: { label: string; before: string; after: string }) {
  const words = useMemo(() => diffWordsWithSpace(before, after), [before, after]);
  return (
    <div className="overflow-hidden rounded-lg border border-border" data-testid="proposal-field">
      <div className="border-b border-border bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground">{label}</div>
      <p className="bg-red-50 px-3 py-2 text-sm leading-relaxed dark:bg-red-950/40">
        <span className="sr-only">Before: </span>
        {words.filter((word) => !word.added).map((word, index) => (
          <span key={index} className={word.removed ? "rounded-xs bg-red-200/80 text-red-900 dark:bg-red-800/60 dark:text-red-100" : undefined}>{word.value}</span>
        ))}
      </p>
      <p className="bg-green-50 px-3 py-2 text-sm leading-relaxed dark:bg-green-950/40">
        <span className="sr-only">After: </span>
        {words.filter((word) => !word.removed).map((word, index) => (
          <span key={index} className={word.added ? "rounded-xs bg-green-200/80 text-green-900 dark:bg-green-800/60 dark:text-green-100" : undefined}>{word.value}</span>
        ))}
      </p>
    </div>
  );
}
