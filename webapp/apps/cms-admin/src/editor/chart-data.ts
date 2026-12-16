// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A chart block's JSON as the editor checks it: the article contract's problems
// (the same messages the preview and `hush-cms posts check` give, without the
// "chart 1" prefix), each placed on the characters it is about where that can
// be told. Free of the DOM, so it is tested on its own.
import { formatChart, parseChart, type Chart } from "@clemii/article/chart";

/** A problem, with the range of the JSON text it is about when that can be told. */
export type ChartProblem = { message: string; from?: number; to?: number };

export type ChartCheck = { chart: Chart; problems: [] } | { chart?: undefined; problems: ChartProblem[] };

type Span = { from: number; to: number };
type Located = { values: Map<string, Span>; keys: Map<string, Span>; error?: { at: number; message: string } };

const pathKey = (path: Array<string | number>) => JSON.stringify(path);

/**
 * Where every value of a JSON text is, by path, and the name of every key; or where
 * the text stops being JSON. A small reader of its own, since JSON.parse gives
 * neither (and words its errors differently in every browser).
 */
export function locate(source: string): Located {
  const values = new Map<string, Span>();
  const keys = new Map<string, Span>();
  let at = 0;
  class Stop extends Error { constructor(readonly at: number, message: string) { super(message); } }
  const space = () => { while (/\s/.test(source[at] ?? "")) at++; };
  const fail = (message: string): never => { throw new Stop(at, message); };
  const string = () => {
    if (source[at] !== '"') fail("expected a string in double quotes");
    at++;
    while (at < source.length && source[at] !== '"') at += source[at] === "\\" ? 2 : 1;
    if (at >= source.length) fail("a string is not closed");
    at++;
  };
  const value = (path: Array<string | number>) => {
    space();
    const from = at;
    const char = source[at];
    if (char === "{") {
      at++;
      space();
      if (source[at] === "}") at++;
      else {
        for (;;) {
          space();
          const keyFrom = at;
          string();
          const name = JSON.parse(source.slice(keyFrom, at)) as string;
          keys.set(pathKey([...path, name]), { from: keyFrom, to: at });
          space();
          if (source[at] !== ":") fail('expected ":" after a key');
          at++;
          value([...path, name]);
          space();
          if (source[at] === ",") { at++; continue; }
          if (source[at] === "}") { at++; break; }
          fail('expected "," or "}"');
        }
      }
    } else if (char === "[") {
      at++;
      space();
      if (source[at] === "]") at++;
      else {
        for (let index = 0; ; index++) {
          value([...path, index]);
          space();
          if (source[at] === ",") { at++; continue; }
          if (source[at] === "]") { at++; break; }
          fail('expected "," or "]"');
        }
      }
    } else if (char === '"') string();
    else {
      const literal = /^(true|false|null|-?\d+(\.\d+)?([eE][+-]?\d+)?)/.exec(source.slice(at));
      if (!literal) fail("expected a value");
      at += literal![0].length;
    }
    values.set(pathKey(path), { from, to: at });
  };
  try {
    value([]);
    space();
    if (at < source.length) fail("unexpected text after the chart");
    return { values, keys };
  } catch (error) {
    if (error instanceof Stop) return { values, keys, error: { at: Math.min(error.at, source.length), message: error.message } };
    throw error;
  }
}

/** Checks a chart block's JSON against the contract and places each problem in the text. */
export function checkChart(source: string): ChartCheck {
  const parsed = parseChart(source);
  if (parsed.chart) return { chart: parsed.chart, problems: [] };
  const located = locate(source);
  if (located.error) {
    // Not JSON: one problem, at the character where it stops, in the contract's words.
    const { at, message } = located.error;
    return { problems: [{ message: `${parsed.problems[0]!.replace(/\s*\(.*\)$/, "")} (${message})`, from: at, to: Math.min(at + 1, source.length) }] };
  }
  return {
    problems: parsed.issues.map(({ path }, index) => {
      const message = parsed.problems[index]!;
      // A field's value; or, for a field that is missing or not allowed, its key or its object.
      const unknown = /^has unknown keys: "(.+?)"/.exec(message.slice(message.indexOf(" ") + 1)) ?? /^has unknown keys: "(.+?)"/.exec(message);
      const span = (unknown && located.keys.get(pathKey([...path, unknown[1]!])))
        ?? located.values.get(pathKey(path))
        ?? (path.length ? located.values.get(pathKey(path.slice(0, -1))) : undefined);
      if (!span) return { message };
      // A whole object or list is marked at its first character, not across many lines.
      const multiline = source.slice(span.from, span.to).includes("\n");
      return { message, from: span.from, to: multiline ? span.from + 1 : span.to };
    }),
  };
}

/** What a chart card shows: the chart, or its JSON. */
export type ChartView = "chart" | "data";

/** A chart opens as the chart; JSON the contract refuses opens as the JSON, with its problems. */
export const initialView = (source: string): ChartView => (checkChart(source).chart ? "chart" : "data");

/**
 * "Show chart" from the JSON: the chart in its one canonical spelling, which the
 * card stores, or nothing while the JSON is not a chart (the JSON stays open).
 */
export function showChart(source: string): { source: string; view: "chart" } | undefined {
  const { chart } = checkChart(source);
  return chart ? { source: formatChart(chart), view: "chart" } : undefined;
}
