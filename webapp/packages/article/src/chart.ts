// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Charts in articles: a fenced code block with the info string "chart" holding
// JSON. This module is the whole block: its schema, its one canonical spelling
// and its rendering as an exhibit (an HTML figure with inline SVG and a data
// table). The renderer (article.ts), the blocks (blocks.ts) and the CMS editor
// share it, so it stays free of Node-only code (see AGENTS.md).
//
// The SVG is laid out in CSS pixels with horizontal positions in percent, so
// one drawing fits every column width while its text keeps its real size: a
// viewBox that scales would shrink the text below 12px on phones.
import rehypeStringify from "rehype-stringify";
import { unified } from "unified";
import { z } from "zod";
import { placeLabels, textDescent, type Band, type Item, type Marker, type X } from "./chart-labels.ts";
import type { BlogLanguage } from "./taxonomy.ts";

/** The info string of a fenced code block that holds a chart. */
export const chartLanguage = "chart";

const oneLine = (max: number) => z.string()
  .min(1, "must not be empty")
  .max(max, `must be at most ${max} characters`)
  .refine((value) => !/[\r\n]/.test(value) && value.trim() === value, "must be one line without leading or trailing spaces");

// Abbreviations that end in a period inside a sentence ("z. B." and "e.g." count as short words or inner periods).
const abbreviations = new Set(["ca", "vs", "bzw", "etc", "inkl", "ggf", "evtl", "usw", "nr", "dr", "mr", "ms", "approx", "incl"]);
/** Whether text holds a sentence end followed by another sentence: ". The", but not "z. B. Die" or "vs. Whisper". */
const secondSentence = (text: string) => [...text.matchAll(/(\S*?)[.!?](?=\s+\p{Lu})/gu)].some(([, word]) => {
  const letters = (word ?? "").replace(/^\P{L}+/u, "");
  return letters.length > 2 && !letters.includes(".") && !abbreviations.has(letters.toLowerCase());
});

/** An action title: the one sentence the reader should take away. */
const actionTitle = oneLine(160)
  .refine((value) => value.length >= 20, "must be at least 20 characters: say what the chart shows")
  .refine((value) => value.endsWith(".") && !value.endsWith("..") && !secondSentence(value.slice(0, -1)),
    "must be one sentence ending with a period (an action title: what the reader should take away)");

const decimals = z.number().int("must be a whole number").min(0, "must be 0 to 4").max(4, "must be 0 to 4");
const highlight = z.array(oneLine(40)).min(1, "must name at least one label").max(12, "can name at most 12 labels");
const notes = z.array(oneLine(300)).min(1, "must hold at least one note").max(4, "can hold at most 4 notes");
const value = z.number({ error: "must be a number" });

const barRow = z.strictObject({
  label: oneLine(40),
  value: value.min(0, "must be 0 or more: bars grow from a zero baseline"),
});

const barPanel = z.strictObject({
  title: oneLine(40).optional(),
  rows: z.array(barRow).min(2, "needs 2 to 12 rows").max(12, "needs 2 to 12 rows"),
});

const barChart = z.strictObject({
  kind: z.literal("bar"),
  title: actionTitle,
  metric: oneLine(60),
  unit: oneLine(24).optional(),
  subtitle: oneLine(160).optional(),
  lowerIsBetter: z.boolean().optional(),
  decimals: decimals.optional(),
  highlight: highlight.optional(),
  panels: z.array(barPanel).min(1, "needs 1 to 6 panels").max(6, "needs 1 to 6 panels"),
  notes: notes.optional(),
  source: oneLine(300),
}).superRefine((chart, context) => {
  const several = chart.panels.length > 1;
  const titles = new Set<string>();
  chart.panels.forEach((panel, index) => {
    if (several && panel.title === undefined) context.addIssue({ code: "custom", path: ["panels", index, "title"], message: "is required when a chart has several panels" });
    if (panel.title !== undefined && titles.has(panel.title)) context.addIssue({ code: "custom", path: ["panels", index, "title"], message: `"${panel.title}" names two panels` });
    if (panel.title !== undefined) titles.add(panel.title);
    const labels = new Set<string>();
    panel.rows.forEach((row, rowIndex) => {
      if (labels.has(row.label)) context.addIssue({ code: "custom", path: ["panels", index, "rows", rowIndex, "label"], message: `"${row.label}" appears twice in this panel` });
      labels.add(row.label);
    });
  });
  const labels = new Set(chart.panels.flatMap((panel) => panel.rows.map((row) => row.label)));
  chart.highlight?.forEach((label, index) => {
    if (!labels.has(label)) context.addIssue({ code: "custom", path: ["highlight", index], message: `"${label}" is not the label of any row` });
  });
});

const axis = z.strictObject({
  metric: oneLine(48),
  unit: oneLine(24).optional(),
  lowerIsBetter: z.boolean().optional(),
  decimals: decimals.optional(),
});

const scatterPoint = z.strictObject({ label: oneLine(32), x: value, y: value });

const scatterChart = z.strictObject({
  kind: z.literal("scatter"),
  title: actionTitle,
  subtitle: oneLine(160).optional(),
  x: axis,
  y: axis,
  highlight: highlight.optional(),
  points: z.array(scatterPoint).min(2, "needs 2 to 20 points").max(20, "needs 2 to 20 points"),
  notes: notes.optional(),
  source: oneLine(300),
}).superRefine((chart, context) => {
  const labels = new Set<string>();
  chart.points.forEach((point, index) => {
    if (labels.has(point.label)) context.addIssue({ code: "custom", path: ["points", index, "label"], message: `"${point.label}" appears twice` });
    labels.add(point.label);
  });
  chart.highlight?.forEach((label, index) => {
    if (!labels.has(label)) context.addIssue({ code: "custom", path: ["highlight", index], message: `"${label}" is not the label of any point` });
  });
});

const chartKinds = { bar: barChart, scatter: scatterChart };

export type BarChart = z.infer<typeof barChart>;
export type ScatterChart = z.infer<typeof scatterChart>;
export type Chart = BarChart | ScatterChart;

/** Where a problem is, as an author finds it in the JSON: panels[0].rows[1].value. */
const pathOf = (path: ReadonlyArray<PropertyKey>) => path.map((key, index) => (typeof key === "number" ? `[${key}]` : `${index ? "." : ""}${String(key)}`)).join("");

/** A problem with a chart's JSON: where it is (keys and indexes from the top), and what is wrong there. */
export type ChartIssue = { path: Array<string | number>; message: string };

/**
 * Reads the JSON of a chart block. Problems name the field and say what is
 * wrong, without a prefix; the article contract adds which chart it is.
 * `issues` holds the same problems, one each, with the path to the field.
 */
export function parseChart(source: string): { chart: Chart; problems?: undefined; issues?: undefined } | { chart?: undefined; problems: string[]; issues: ChartIssue[] } {
  const fail = (issues: ChartIssue[]) => ({
    issues, problems: issues.map(({ path, message }) => (path.length ? `${pathOf(path)} ${message}` : message)),
  });
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch (error) {
    return fail([{ path: [], message: `is not valid JSON (${(error as Error).message})` }]);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return fail([{ path: [], message: "must be a JSON object" }]);
  const kind = (data as { kind?: unknown }).kind;
  const schema = typeof kind === "string" && Object.hasOwn(chartKinds, kind) ? chartKinds[kind as keyof typeof chartKinds] : undefined;
  if (!schema) return fail([{ path: [], message: `kind must be "bar" or "scatter"` }]);
  const result = schema.safeParse(data);
  if (!result.success) {
    return fail(result.error.issues.map((issue) => ({
      path: issue.path.map((key) => (typeof key === "number" ? key : String(key))),
      message: issue.code === "unrecognized_keys" ? `has unknown keys: ${issue.keys.map((key) => `"${key}"`).join(", ")}` : issue.message,
    })));
  }
  // Read back from its canonical spelling, so keys are in one order however it was typed.
  return { chart: JSON.parse(formatChart(result.data)) as Chart };
}

// One order for every key of every object in a chart: each object's keys keep their relative order here.
const keyOrder = ["kind", "title", "label", "metric", "unit", "subtitle", "lowerIsBetter", "decimals", "x", "y", "value",
  "highlight", "panels", "points", "rows", "notes", "source"];
const rank = (key: string) => (keyOrder.includes(key) ? keyOrder.indexOf(key) : keyOrder.length);

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
const isPrimitive = (value: Json) => value === null || typeof value !== "object";

function writeJson(value: Json, indent: string): string {
  if (isPrimitive(value)) return JSON.stringify(value);
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    const flat = `[${value.map((item) => writeJson(item, inner)).join(", ")}]`;
    // Short lists of words stay on one line; rows, points and long notes get a line each.
    if (value.every(isPrimitive) && indent.length + flat.length <= 72) return flat;
    return `[\n${value.map((item) => `${inner}${writeJson(item, inner)}`).join(",\n")}\n${indent}]`;
  }
  const entries = Object.entries(value).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => rank(a) - rank(b));
  const pairs = entries.map(([key, entry]) => `${JSON.stringify(key)}: ${writeJson(entry, inner)}`);
  // An object of plain values (a row, a point, an axis) is one line.
  if (entries.every(([, entry]) => isPrimitive(entry))) return `{${pairs.join(", ")}}`;
  return `{\n${pairs.map((pair) => `${inner}${pair}`).join(",\n")}\n${indent}}`;
}

/** The one spelling of a chart's JSON: keys in a fixed order, a line per field, row or point. */
export function formatChart(chart: Chart): string {
  return writeJson(chart as unknown as Json, "");
}

// Rendering ------------------------------------------------------------------

/** A node of the HTML syntax tree (hast), as far as charts build it. */
export type ChartNode =
  | { type: "element"; tagName: string; properties: Record<string, string | number | boolean | string[]>; children: ChartNode[] }
  | { type: "text"; value: string };

type Properties = Record<string, string | number | boolean | string[] | undefined>;
const h = (tagName: string, properties: Properties = {}, ...children: Array<ChartNode | string | false | undefined>): ChartNode => ({
  type: "element", tagName,
  properties: Object.fromEntries(Object.entries(properties).filter(([, value]) => value !== undefined)) as Record<string, string | number | boolean | string[]>,
  children: children.filter((child): child is ChartNode | string => child !== false && child !== undefined)
    .map((child) => (typeof child === "string" ? { type: "text", value: child } : child)),
});

const words: Record<BlogLanguage, { data: string; note: string; notes: string; source: string; lowerIsBetter: string }> = {
  en: { data: "Show the data", note: "Note:", notes: "Notes:", source: "Source:", lowerIsBetter: "lower is better" },
  de: { data: "Daten anzeigen", note: "Hinweis:", notes: "Hinweise:", source: "Quelle:", lowerIsBetter: "niedriger ist besser" },
};

/** The decimals the values are written with: the chart's choice, else as many as the most precise value has (at most 2). */
const decimalsOf = (values: number[], chosen?: number) => chosen ?? Math.min(2, Math.max(0, ...values.map((value) => (String(value).split(".")[1] ?? "").length)));

function numberFormat(lang: BlogLanguage, digits: number) {
  const format = new Intl.NumberFormat(lang === "de" ? "de-DE" : "en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return (value: number) => format.format(value).replace("-", "−");
}

/** Estimated advance of text in the site's sans at a font size, for layout at build time (there is no DOM). */
export function textWidth(text: string, size: number, bold = false) {
  let em = 0;
  for (const char of text) {
    if (/[0-9]/.test(char)) em += 0.6;
    else if (/[iljI.,:;'|!()   ]/.test(char)) em += 0.3;
    else if (/[mwMW]/.test(char)) em += 0.86;
    else if (/[A-Z]/.test(char)) em += 0.68;
    else em += 0.55;
  }
  return em * size * (bold ? 1.06 : 1);
}

/** "Metric, unit" with the metric bold, as the subtitle and axis titles show it. */
const metricLine = (metric: string, unit: string | undefined, lowerIsBetter: boolean | undefined, lang: BlogLanguage) => {
  const rest = [unit, lowerIsBetter ? words[lang].lowerIsBetter : undefined].filter(Boolean).join(", ");
  return { bold: rest ? `${metric},` : metric, rest: rest ? ` ${rest}` : "" };
};

// Bars: a label above each bar, the value at its end, one value scale for every panel.
const bar = { label: 14, value: 14, labelBaseline: 14, top: 21, thickness: 20, gap: 15, radius: 4 };
/** The narrowest a panel of several gets (one of three side by side, or of two at the breakpoint); labels and values fit there. */
const narrowestPanel = 200;
/** The narrowest the article column gets (a 320px phone). */
const narrowestColumn = 280;

/** Splits a label into lines that fit a width, at spaces; a single word wider than that stays whole. */
export function wrapLabel(label: string, width: number, size: number, bold: boolean) {
  const lines: string[] = [];
  for (const word of label.split(" ")) {
    const last = lines.at(-1);
    if (last !== undefined && textWidth(`${last} ${word}`, size, bold) <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

const labelLineHeight = 18;

function barPanelSvg(chart: BarChart, panel: BarChart["panels"][number], max: number, reach: number, format: (value: number) => string) {
  const highlighted = new Set(chart.highlight ?? []);
  // Labels fit the narrowest the panel gets: a phone's column for a single panel, else a column of three.
  const labelWidth = chart.panels.length > 1 ? narrowestPanel : narrowestColumn;
  let y = 0;
  const rows = panel.rows.flatMap((row) => {
    const on = highlighted.has(row.label);
    const lines = wrapLabel(row.label, labelWidth, bar.label, on);
    const top = y;
    const barY = top + bar.top + (lines.length - 1) * labelLineHeight;
    y = barY + bar.thickness + bar.gap;
    const share = max > 0 ? (row.value / max) * reach * 100 : 0;
    const width = `${+share.toFixed(3)}%`;
    const highlight = on ? ["is-highlight"] : [];
    return [
      h("text", { className: ["blog-chart-label", ...highlight], x: 0, y: top + bar.labelBaseline },
        ...(lines.length === 1 ? [row.label] : lines.map((line, index) => h("tspan", { x: 0, dy: index ? labelLineHeight : undefined }, line)))),
      // The data end is rounded, the end at the baseline square: a rounded bar under a square half.
      h("rect", { className: ["blog-chart-bar", ...highlight], x: 0, y: barY, width, height: bar.thickness, rx: bar.radius }),
      h("rect", { className: ["blog-chart-bar", ...highlight], x: 0, y: barY, width: `${+(share / 2).toFixed(3)}%`, height: bar.thickness }),
      h("text", { className: ["blog-chart-value", ...highlight], x: width, dx: 6, y: barY + bar.thickness / 2 + bar.value * 0.35 }, format(row.value)),
      // The zero baseline, beside each bar only, so it never runs through the labels above them.
      h("line", { className: ["blog-chart-baseline"], x1: 0.5, x2: 0.5, y1: barY - 3, y2: barY + bar.thickness + 3 }),
    ];
  });
  return h("svg", { className: ["blog-chart-svg"], width: "100%", height: y - bar.gap, focusable: "false" }, ...rows);
}

function barTable(chart: BarChart, format: (value: number) => string, lang: BlogLanguage) {
  const labels = [...new Set(chart.panels.flatMap((panel) => panel.rows.map((row) => row.label)))];
  const corner = `${chart.metric}${chart.unit ? `, ${chart.unit}` : ""}`;
  const heads = chart.panels.length > 1 ? chart.panels.map((panel) => panel.title!) : [chart.panels[0]!.title ?? corner];
  return dataTable(lang, [chart.panels.length > 1 || chart.panels[0]!.title ? corner : "", ...heads], labels.map((label) => [
    label, ...chart.panels.map((panel) => {
      const row = panel.rows.find((candidate) => candidate.label === label);
      return row ? format(row.value) : "";
    }),
  ]));
}

function renderBars(chart: BarChart, lang: BlogLanguage) {
  const values = chart.panels.flatMap((panel) => panel.rows.map((row) => row.value));
  const format = numberFormat(lang, decimalsOf(values, chart.decimals));
  const max = Math.max(...values);
  // The longest bar leaves room for its value label in the narrowest panel.
  const widest = Math.max(...values.map((value) => textWidth(format(value), bar.value, true)));
  const reach = Math.min(0.9, Math.max(0.5, 1 - (widest + 12) / narrowestPanel));
  const panels = h("div", { className: ["blog-chart-panels"], dataCount: chart.panels.length }, ...chart.panels.map((panel) => h("div", { className: ["blog-chart-panel"] },
    panel.title !== undefined ? h("p", { className: ["blog-chart-panel-title"] }, panel.title) : undefined,
    barPanelSvg(chart, panel, max, reach, format))));
  return { panels, table: barTable(chart, format, lang) };
}

// Scatter: points in the plot, each labelled beside it (chart-labels.ts places the labels).
const plot = { top: 40, height: 300, inset: 14, font: 13, numberFont: 12, tick: 12 };
const scatterHeight = plot.top + plot.height + 44;
/**
 * The plot widths labels are placed for, from a 320px phone's column (280px) to the article
 * column; article.css shows each band's labels by the plot's width (keep the two in step).
 */
export const scatterBands: Band[] = [
  { name: "xs", from: 280, to: 339 },
  { name: "s", from: 340, to: 419 },
  { name: "m", from: 420, to: 559 },
  { name: "l", from: 560, to: 760 },
];
/**
 * Text widths for placing labels: the estimate with room for wider fonts than the site's
 * (Verdana, the widest common fallback, draws up to 12% wider than textWidth estimates).
 */
const labelWidth = (text: string, size: number, bold: boolean) => textWidth(text, size, bold) * 1.12 + 2;

/**
 * Round steps (1, 2, 2.5 or 5 times a power of ten) covering the values with 3 to
 * `most` ticks, the tightest that fits, so the axis has no needless empty space.
 */
export function niceTicks(min: number, max: number, most: number) {
  if (min === max) { min -= 1; max += 1; }
  let best: { ticks: number[]; step: number } | undefined;
  const power = 10 ** Math.floor(Math.log10(max - min));
  for (const scale of [power / 100, power / 10, power, power * 10]) {
    for (const factor of [1, 2, 2.5, 5]) {
      const step = +(factor * scale).toPrecision(6);
      const start = Math.floor(min / step + 1e-9) * step;
      const end = Math.ceil(max / step - 1e-9) * step;
      const count = Math.round((end - start) / step) + 1;
      if (count < 3 || count > most) continue;
      const ticks = Array.from({ length: count }, (_tick, index) => +(start + index * step).toFixed(10));
      const span = end - start;
      const bestSpan = best ? best.ticks.at(-1)! - best.ticks[0]! : Infinity;
      if (span < bestSpan - 1e-9 || (Math.abs(span - bestSpan) <= 1e-9 && count < best!.ticks.length)) best = { ticks, step };
    }
  }
  return best!;
}

/** The scatter plot's geometry: markers, tick labels and the labels placed for every band. Exported for tests. */
export function scatterLayout(chart: ScatterChart, lang: BlogLanguage) {
  const xs = chart.points.map((point) => point.x);
  const ys = chart.points.map((point) => point.y);
  const xTicks = niceTicks(Math.min(...xs), Math.max(...xs), 6);
  const yTicks = niceTicks(Math.min(...ys), Math.max(...ys), 8);
  // Ticks may show fewer decimals than the data when their step is whole.
  const tickFormat = (step: number, chosen?: number) => numberFormat(lang, Math.min(chosen ?? 4, (String(step).split(".")[1] ?? "").length));
  const formatXTick = tickFormat(xTicks.step, chart.x.decimals);
  const formatYTick = tickFormat(yTicks.step, chart.y.decimals);
  const [x0, x1] = [xTicks.ticks[0]!, xTicks.ticks.at(-1)!];
  const [y0, y1] = [yTicks.ticks[0]!, yTicks.ticks.at(-1)!];
  const xOf = (value: number): X => {
    const share = (value - x0) / (x1 - x0);
    return { share, offset: plot.inset - share * 2 * plot.inset };
  };
  const yOf = (value: number) => +(plot.top + plot.height - ((value - y0) / (y1 - y0)) * plot.height).toFixed(2);
  const highlighted = new Set(chart.highlight ?? []);
  // Values sit on their gridlines at the left, the lowest on the axis.
  const yLabels = yTicks.ticks.map((tick) => ({ y: yOf(tick), text: formatYTick(tick), axis: tick === y0 }));
  const obstacles: Item[] = yLabels.map(({ y, text }) => ({ x: { share: 0, offset: 0 }, anchor: "start", width: labelWidth(text, plot.tick, false), top: y - 5 - plot.tick, bottom: y - 2 }));
  const markers: Marker[] = chart.points.map((point) => ({
    label: point.label, x: xOf(point.x), y: yOf(point.y), r: highlighted.has(point.label) ? 7 : 4.5, highlight: highlighted.has(point.label),
  }));
  const layouts = placeLabels({
    markers, obstacles, top: 22, bottom: plot.top + plot.height - 1, font: plot.font, numberFont: plot.numberFont, widthOf: labelWidth, bands: scatterBands,
  });
  const xLabels = xTicks.ticks.map((tick, index) => ({ x: xOf(tick), text: formatXTick(tick), index, last: index === xTicks.ticks.length - 1 }));
  return { markers, obstacles, layouts, yLabels, xLabels, font: plot.font, numberFont: plot.numberFont };
}

const percent = (x: X) => `${+(x.share * 100).toFixed(3)}%`;

function renderScatter(chart: ScatterChart, lang: BlogLanguage) {
  const formatX = numberFormat(lang, decimalsOf(chart.points.map((point) => point.x), chart.x.decimals));
  const formatY = numberFormat(lang, decimalsOf(chart.points.map((point) => point.y), chart.y.decimals));
  const { markers, layouts, yLabels, xLabels } = scatterLayout(chart, lang);
  const bottom = plot.top + plot.height;

  const nodes: ChartNode[] = [];
  for (const { y, text, axis } of yLabels) {
    nodes.push(h("line", { className: [axis ? "blog-chart-axis" : "blog-chart-grid"], x1: 0, x2: "100%", y1: y, y2: y }));
    nodes.push(h("text", { className: ["blog-chart-tick"], x: 0, y: y - 5 }, text));
  }
  for (const { x, text, index, last } of xLabels) {
    const anchor = index === 0 ? "start" : last ? "end" : "middle";
    const shift = anchor === "start" ? -plot.inset : anchor === "end" ? plot.inset : 0;
    nodes.push(h("text", { className: ["blog-chart-tick"], x: percent(x), dx: +(x.offset + shift).toFixed(2), y: bottom + 18, textAnchor: anchor }, text));
  }
  const yTitle = metricLine(chart.y.metric, chart.y.unit, chart.y.lowerIsBetter, lang);
  const xTitle = metricLine(chart.x.metric, chart.x.unit, chart.x.lowerIsBetter, lang);
  nodes.push(h("text", { className: ["blog-chart-axis-title"], x: 0, y: 14 }, h("tspan", { className: ["blog-chart-strong"] }, yTitle.bold), yTitle.rest));
  nodes.push(h("text", { className: ["blog-chart-axis-title"], x: "100%", y: scatterHeight - 4, textAnchor: "end" }, h("tspan", { className: ["blog-chart-strong"] }, xTitle.bold), xTitle.rest));

  // Context points first, highlights on top.
  for (const marker of [...markers].sort((a, b) => Number(a.highlight) - Number(b.highlight))) {
    nodes.push(h("circle", {
      className: ["blog-chart-point", ...(marker.highlight ? ["is-highlight"] : [])],
      cx: percent(marker.x), cy: marker.y, r: marker.r, transform: `translate(${+marker.x.offset.toFixed(2)} 0)`,
    }));
  }

  const byLabel = new Map(markers.map((marker) => [marker.label, marker]));
  const sets = layouts.map(({ band, placements, key }) => {
    const labels = placements.flatMap((placement) => {
      const marker = byLabel.get(placement.label)!;
      const size = placement.kind === "number" ? plot.numberFont : plot.font;
      const leader = placement.leader
        ? [h("line", { className: ["blog-chart-leader"], x1: percent(marker.x), x2: percent(marker.x), y1: +placement.leader.y1.toFixed(2), y2: +placement.leader.y2.toFixed(2), transform: `translate(${+marker.x.offset.toFixed(2)} 0)` })]
        : [];
      return [...leader, h("text", {
        className: [placement.kind === "number" ? "blog-chart-point-number" : "blog-chart-point-label", ...(marker.highlight ? ["is-highlight"] : [])],
        x: percent(placement.item.x), dx: +placement.item.x.offset.toFixed(2), y: +(placement.item.bottom - size * textDescent).toFixed(2),
        textAnchor: placement.item.anchor === "start" ? undefined : placement.item.anchor,
      }, placement.text)];
    });
    const keyNode = key.length
      ? h("p", { className: ["blog-chart-key"] }, ...key.flatMap(({ number, label }, index) => [
        ...(index ? [" "] : []), h("span", {}, h("b", {}, String(number)), ` ${label}`),
      ]))
      : undefined;
    return { band, labels, key: keyNode };
  });
  // One set when every band places every label alike; else each band its own, shown by the plot's width.
  const same = new Set(sets.map((set) => JSON.stringify([set.labels, set.key]))).size === 1;
  const ranged = (node: ChartNode, band: Band) => (same || node.type !== "element" ? node : { ...node, properties: { ...node.properties, dataRange: band.name } });
  for (const set of same ? sets.slice(0, 1) : sets) nodes.push(ranged(h("g", { className: ["blog-chart-labels"] }, ...set.labels), set.band));
  const keys = (same ? sets.slice(0, 1) : sets).flatMap((set) => (set.key ? [ranged(set.key, set.band)] : []));

  const svg = h("svg", { className: ["blog-chart-svg"], width: "100%", height: scatterHeight, focusable: "false" }, ...nodes);
  const head = (axisSpec: ScatterChart["x"]) => `${axisSpec.metric}${axisSpec.unit ? `, ${axisSpec.unit}` : ""}`;
  const table = dataTable(lang, ["", head(chart.x), head(chart.y)], chart.points.map((point) => [point.label, formatX(point.x), formatY(point.y)]));
  return { panels: h("div", { className: ["blog-chart-panels"], dataCount: 1 }, h("div", { className: ["blog-chart-panel"] }, svg, ...keys)), table };
}

function dataTable(lang: BlogLanguage, head: string[], rows: string[][]) {
  return h("details", { className: ["blog-chart-data"] },
    h("summary", {}, words[lang].data),
    h("table", {},
      h("thead", {}, h("tr", {}, ...head.map((cell) => h("th", { scope: "col" }, cell)))),
      h("tbody", {}, ...rows.map(([label, ...cells]) => h("tr", {}, h("th", { scope: "row" }, label!), ...cells.map((cell) => h("td", {}, cell)))))));
}

/**
 * A chart as an exhibit: the action title and the metric above, the drawing,
 * notes and source below, and every number in a table under "Show the data".
 * `id` is unique on the page; it names the title the drawing is labelled by.
 */
export function renderChart(chart: Chart, lang: BlogLanguage, id: string): ChartNode {
  const { panels, table } = chart.kind === "bar" ? renderBars(chart, lang) : renderScatter(chart, lang);
  const metric = chart.kind === "bar" ? metricLine(chart.metric, chart.unit, chart.lowerIsBetter, lang) : undefined;
  const subtitle = metric || chart.subtitle
    ? h("p", { className: ["blog-chart-subtitle"], id: `${id}-subtitle` },
      ...(metric ? [h("strong", {}, metric.bold), metric.rest] : []),
      ...(chart.subtitle ? [`${metric ? " · " : ""}${chart.subtitle}`] : []))
    : undefined;
  const notes = chart.notes?.length
    ? h("p", {}, h("span", { className: ["blog-chart-foot-label"] }, words[lang][chart.notes.length > 1 ? "notes" : "note"]), ` ${chart.notes.join(" ")}`)
    : undefined;
  return h("figure", { className: ["blog-chart"], id, dataChart: chart.kind },
    h("figcaption", { className: ["blog-chart-head"] },
      h("p", { className: ["blog-chart-title"], id: `${id}-title` }, chart.title),
      subtitle),
    h("div", { className: ["blog-chart-plot"], role: "img", ariaLabelledBy: `${id}-title`, ariaDescribedBy: subtitle ? `${id}-subtitle` : undefined }, panels),
    h("div", { className: ["blog-chart-foot"] },
      notes,
      h("p", {}, h("span", { className: ["blog-chart-foot-label"] }, words[lang].source), ` ${chart.source}`)),
    table);
}

/** A chart as the HTML the website serves for it: renderChart, written out as renderArticle writes articles. */
export function chartHtml(chart: Chart, lang: BlogLanguage, id: string): string {
  return unified().use(rehypeStringify).stringify({ type: "root", children: [renderChart(chart, lang, id)] } as never);
}
