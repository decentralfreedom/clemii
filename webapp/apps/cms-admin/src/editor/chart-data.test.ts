// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { expect, test } from "bun:test";
import { chartHtml, formatChart, parseChart } from "@clemii/article/chart";
import { checkChart, initialView, locate, showChart } from "./chart-data";

const valid = formatChart(parseChart(JSON.stringify({
  kind: "bar",
  title: "Local dictation finished every clip faster than the cloud service.",
  metric: "Time to text",
  unit: "s",
  highlight: ["clemii"],
  panels: [{ rows: [{ label: "clemii", value: 0.4 }, { label: "Cloud", value: 1.2 }] }],
  source: "clemii test",
})).chart!);

test("a valid chart has no problems and reads as the chart", () => {
  const check = checkChart(valid);
  expect(check.problems).toEqual([]);
  expect(check.chart!.kind).toBe("bar");
});

test("a contract problem has the contract's message and marks the value it is about", () => {
  const source = valid.replace('"value": 1.2', '"value": -1.2');
  const [problem, ...others] = checkChart(source).problems;
  expect(others).toEqual([]);
  expect(problem!.message).toBe("panels[0].rows[1].value must be 0 or more: bars grow from a zero baseline");
  expect(source.slice(problem!.from, problem!.to)).toBe("-1.2");
});

test("an unknown key marks the key, a missing field its object", () => {
  const unknown = checkChart(valid.replace('"unit": "s",', '"unit": "s", "colour": "red",'));
  expect(unknown.problems[0]!.message).toBe('has unknown keys: "colour"');
  const source = valid.replace('"unit": "s",', '"unit": "s", "colour": "red",');
  expect(source.slice(unknown.problems[0]!.from, unknown.problems[0]!.to)).toBe('"colour"');
  const missing = valid.replace(/,\n {2}"source": "clemii test"/, "");
  const problem = checkChart(missing).problems[0]!;
  expect(problem.message).toBe("source Invalid input: expected string, received undefined");
  // The whole chart is the object it is missing from: marked at its first character.
  expect([problem.from, problem.to]).toEqual([0, 1]);
});

test("text that is not JSON is one problem at the character where it stops", () => {
  const source = valid.replace('"metric": "Time to text",', '"metric": "Time to text"');
  const [problem, ...others] = checkChart(source).problems;
  expect(others).toEqual([]);
  expect(problem!.message).toBe('is not valid JSON (expected "," or "}")');
  expect(source.slice(problem!.from!).trimStart().startsWith('"unit"')).toBe(true);
  expect(checkChart("").problems[0]).toEqual({ message: "is not valid JSON (expected a value)", from: 0, to: 0 });
});

test("locate finds every value by its path", () => {
  const { values, keys, error } = locate('{"a": [1, {"b": "x"}], "c": true}');
  expect(error).toBeUndefined();
  const at = (path: Array<string | number>) => values.get(JSON.stringify(path));
  expect(at(["a", 1, "b"])).toEqual({ from: 16, to: 19 });
  expect(at(["c"])).toEqual({ from: 28, to: 32 });
  expect(keys.get(JSON.stringify(["c"]))).toEqual({ from: 23, to: 26 });
});

test("a chart card opens as the chart, or as its JSON when the contract refuses it", () => {
  expect(initialView(valid)).toBe("chart");
  expect(initialView(valid.replace('"value": 1.2', '"value": "1.2"'))).toBe("data");
  expect(initialView("{oops")).toBe("data");
});

test("Show chart stores the canonical spelling, and is refused while the JSON is not a chart", () => {
  const typed = JSON.stringify(JSON.parse(valid));
  expect(showChart(typed)).toEqual({ source: valid, view: "chart" });
  expect(showChart(valid)).toEqual({ source: valid, view: "chart" });
  expect(showChart(valid.replace('"kind": "bar"', '"kind": "pie"'))).toBeUndefined();
});

test("the card draws what the website draws", () => {
  const html = chartHtml(checkChart(valid).chart!, "en", "editor-chart-1");
  expect(html).toContain('role="img" aria-labelledby="editor-chart-1-title"');
  expect(html).toContain(">Local dictation finished every clip faster than the cloud service.</p>");
  expect(html).toContain("<summary>Show the data</summary>");
});
