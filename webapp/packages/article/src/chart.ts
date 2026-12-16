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
import { z } from "zod";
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

/**
 * Reads the JSON of a chart block. Problems name the field and say what is
 * wrong, without a prefix; the article contract adds which chart it is.
 */
export function parseChart(source: string): { chart: Chart; problems?: undefined } | { chart?: undefined; problems: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch (error) {
    return { problems: [`is not valid JSON (${(error as Error).message})`] };
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return { problems: ["must be a JSON object"] };
  const kind = (data as { kind?: unknown }).kind;
  const schema = typeof kind === "string" && Object.hasOwn(chartKinds, kind) ? chartKinds[kind as keyof typeof chartKinds] : undefined;
  if (!schema) return { problems: [`kind must be "bar" or "scatter"`] };
  const result = schema.safeParse(data);
  if (!result.success) {
    return { problems: result.error.issues.map((issue) => {
      const where = pathOf(issue.path);
      const message = issue.code === "unrecognized_keys" ? `has unknown keys: ${issue.keys.map((key) => `"${key}"`).join(", ")}` : issue.message;
      return where ? `${where} ${message}` : message;
    }) };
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

// Scatter: points in the plot, each labelled beside it.
const plot = { top: 40, height: 260, inset: 14, font: 13, tick: 12 };
const scatterHeight = plot.top + plot.height + 44;
/**
 * The widths a scatter plot's labels are placed for: one set of places each for small phones
 * (from a 320px phone's column), phones and wider plots (up to the article column). The page
 * shows the set for its width (article.css). Positions are linear in the width, so steps
 * between the ends catch labels that clear each other one way at one end and another way at the other.
 */
const scatterRanges = { small: [280, 310, 339], medium: [340, 420, 519], wide: [520, 600, 680, 740] } as const;

/** Round steps (1, 2, 5 times a power of ten) covering the values, about `count` of them. */
export function niceTicks(min: number, max: number, count: number) {
  if (min === max) { min -= 1; max += 1; }
  const rough = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => +(factor * power).toPrecision(6)).find((candidate) => candidate >= rough)!;
  const start = Math.floor(min / step + 1e-9) * step;
  const end = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let tick = start; tick <= end + step / 1e6; tick += step) ticks.push(+tick.toFixed(10));
  return { ticks, step };
}

type Box = { left: number; right: number; top: number; bottom: number };
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/** A horizontal position: a share of the width plus pixels, so it holds at any width. */
type X = { share: number; offset: number };
const at = ({ share, offset }: X, width: number) => share * width + offset;

function renderScatter(chart: ScatterChart, lang: BlogLanguage) {
  const xs = chart.points.map((point) => point.x);
  const ys = chart.points.map((point) => point.y);
  const formatX = numberFormat(lang, decimalsOf(xs, chart.x.decimals));
  const formatY = numberFormat(lang, decimalsOf(ys, chart.y.decimals));
  const xTicks = niceTicks(Math.min(...xs), Math.max(...xs), 4);
  const yTicks = niceTicks(Math.min(...ys), Math.max(...ys), 4);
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
  const yOf = (value: number) => plot.top + plot.height - ((value - y0) / (y1 - y0)) * plot.height;
  const bottom = plot.top + plot.height;
  const highlighted = new Set(chart.highlight ?? []);

  const nodes: ChartNode[] = [];
  const obstacles: Array<{ x: X; width: number; top: number; bottom: number; anchor: "start" | "middle" | "end" }> = [];
  // Gridlines, with their values sitting on them at the left.
  for (const tick of yTicks.ticks) {
    const y = +yOf(tick).toFixed(2);
    nodes.push(h("line", { className: [tick === y0 ? "blog-chart-axis" : "blog-chart-grid"], x1: 0, x2: "100%", y1: y, y2: y }));
    if (tick === y0) continue;
    const label = formatYTick(tick);
    nodes.push(h("text", { className: ["blog-chart-tick"], x: 0, y: y - 5 }, label));
    obstacles.push({ x: { share: 0, offset: 0 }, width: textWidth(label, plot.tick), top: y - 5 - plot.tick, bottom: y, anchor: "start" });
  }
  xTicks.ticks.forEach((tick, index) => {
    const x = xOf(tick);
    const anchor = index === 0 ? "start" : index === xTicks.ticks.length - 1 ? "end" : "middle";
    const shift = anchor === "start" ? -plot.inset : anchor === "end" ? plot.inset : 0;
    nodes.push(h("text", { className: ["blog-chart-tick"], x: `${+(x.share * 100).toFixed(3)}%`, dx: +(x.offset + shift).toFixed(2), y: bottom + 18, textAnchor: anchor }, formatXTick(tick)));
  });
  const yTitle = metricLine(chart.y.metric, chart.y.unit, chart.y.lowerIsBetter, lang);
  const xTitle = metricLine(chart.x.metric, chart.x.unit, chart.x.lowerIsBetter, lang);
  nodes.push(h("text", { className: ["blog-chart-axis-title"], x: 0, y: 14 }, h("tspan", { className: ["blog-chart-strong"] }, yTitle.bold), yTitle.rest));
  nodes.push(h("text", { className: ["blog-chart-axis-title"], x: "100%", y: scatterHeight - 4, textAnchor: "end" }, h("tspan", { className: ["blog-chart-strong"] }, xTitle.bold), xTitle.rest));

  // Context points first, highlights on top.
  const drawOrder = [...chart.points].sort((a, b) => Number(highlighted.has(a.label)) - Number(highlighted.has(b.label)));
  const radius = (label: string) => (highlighted.has(label) ? 7 : 4.5);
  for (const point of drawOrder) {
    const x = xOf(point.x);
    nodes.push(h("circle", {
      className: ["blog-chart-point", ...(highlighted.has(point.label) ? ["is-highlight"] : [])],
      cx: `${+(x.share * 100).toFixed(3)}%`, cy: +yOf(point.y).toFixed(2), r: radius(point.label), transform: `translate(${+x.offset.toFixed(2)} 0)`,
    }));
  }
  for (const point of chart.points) {
    const r = radius(point.label) + 1;
    obstacles.push({ x: xOf(point.x), width: 2 * r, top: yOf(point.y) - r, bottom: yOf(point.y) + r, anchor: "middle" });
  }

  const boxAt = (item: (typeof obstacles)[number], width: number): Box => {
    const x = at(item.x, width);
    const left = item.anchor === "start" ? x : item.anchor === "end" ? x - item.width : x - item.width / 2;
    return { left, right: left + item.width, top: item.top, bottom: item.bottom };
  };
  type Candidate = { dx: number; baseline: number; anchor: "start" | "middle" | "end" };
  const labelItem = (point: ScatterChart["points"][number], candidate: Candidate) => ({
    x: { share: xOf(point.x).share, offset: xOf(point.x).offset + candidate.dx }, width: textWidth(point.label, plot.font, highlighted.has(point.label)),
    top: candidate.baseline - plot.font * 0.78, bottom: candidate.baseline + plot.font * 0.22, anchor: candidate.anchor,
  });
  const candidatesOf = (point: ScatterChart["points"][number]): Candidate[] => {
    const y = yOf(point.y);
    const gap = radius(point.label) + 5;
    return [
      { dx: gap, baseline: y + plot.font * 0.35, anchor: "start" },
      { dx: -gap, baseline: y + plot.font * 0.35, anchor: "end" },
      { dx: 0, baseline: y - gap - 2, anchor: "middle" },
      { dx: 0, baseline: y + gap + plot.font * 0.8, anchor: "middle" },
      { dx: gap - 3, baseline: y - gap + 1, anchor: "start" },
      { dx: -gap + 3, baseline: y - gap + 1, anchor: "end" },
      { dx: gap - 3, baseline: y + gap + plot.font * 0.6, anchor: "start" },
      { dx: -gap + 3, baseline: y + gap + plot.font * 0.6, anchor: "end" },
      // Last, a line further away, where a crowded corner leaves no room beside the point.
      { dx: gap - 5, baseline: y - gap - plot.font, anchor: "start" },
      { dx: -gap + 5, baseline: y - gap - plot.font, anchor: "end" },
      { dx: gap - 5, baseline: y + gap + plot.font * 1.6, anchor: "start" },
      { dx: -gap + 5, baseline: y + gap + plot.font * 1.6, anchor: "end" },
    ];
  };
  /** Places labels one after another, each at the first place beside its point that clears what is placed at every width. */
  const place = (order: ScatterChart["points"], widths: readonly number[]) => {
    const placed = [...obstacles];
    const chosen = new Map<string, Candidate>();
    let total = 0;
    let distance = 0;
    for (const point of order) {
      let best: { candidate: Candidate; cost: number } | undefined;
      for (const candidate of candidatesOf(point)) {
        const item = labelItem(point, candidate);
        let cost = 0;
        for (const size of widths) {
          const box = boxAt(item, size);
          // Outside the drawing, or over the axis titles and tick labels below the plot, costs most.
          cost += 4 * (Math.max(0, -box.left) + Math.max(0, box.right - size)) * plot.font;
          cost += 4 * (Math.max(0, plot.top - 6 - box.top) + Math.max(0, box.bottom - bottom - 2)) * item.width;
          for (const other of placed) cost += overlap(box, boxAt(other, size));
        }
        if (!best || cost < best.cost) best = { candidate, cost };
        if (cost === 0) break;
      }
      chosen.set(point.label, best!.candidate);
      placed.push(labelItem(point, best!.candidate));
      total += best!.cost;
      // How far down the list of places (nearest first) the label had to go.
      distance += candidatesOf(point).findIndex((candidate) => candidate.dx === best!.candidate.dx && candidate.baseline === best!.candidate.baseline && candidate.anchor === best!.candidate.anchor);
    }
    return { chosen, total, distance };
  };
  const better = (a: ReturnType<typeof place>, b: ReturnType<typeof place>) => a.total < b.total || (a.total === b.total && a.distance < b.distance);
  /** The labels for a range of widths: highlights first, then other orders (a fixed sequence, so builds repeat) while they clear more, or stay nearer their points. */
  const labelsFor = (widths: readonly number[]) => {
    let order = [...chart.points].sort((a, b) => Number(highlighted.has(b.label)) - Number(highlighted.has(a.label)));
    let best = place(order, widths);
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let attempt = 0; attempt < 40 && (best.total > 0 || best.distance > 0); attempt++) {
      order = [...order];
      // A Fisher-Yates shuffle with the fixed sequence.
      for (let index = order.length - 1; index > 0; index--) {
        const other = Math.floor(random() * (index + 1));
        [order[index], order[other]] = [order[other]!, order[index]!];
      }
      const tried = place(order, widths);
      if (better(tried, best)) best = tried;
    }
    return chart.points.map((point) => {
      const candidate = best.chosen.get(point.label)!;
      const x = xOf(point.x);
      return h("text", {
        className: ["blog-chart-point-label", ...(highlighted.has(point.label) ? ["is-highlight"] : [])],
        x: `${+(x.share * 100).toFixed(3)}%`, dx: +(x.offset + candidate.dx).toFixed(2), y: +candidate.baseline.toFixed(2),
        textAnchor: candidate.anchor === "start" ? undefined : candidate.anchor,
      }, point.label);
    });
  };
  const sets = Object.entries(scatterRanges).map(([range, widths]) => ({ range, labels: labelsFor(widths) }));
  // One set when every range places every label alike; else each range its own, shown by width.
  if (new Set(sets.map((set) => JSON.stringify(set.labels))).size === 1) nodes.push(h("g", { className: ["blog-chart-labels"] }, ...sets[0]!.labels));
  else nodes.push(...sets.map((set) => h("g", { className: ["blog-chart-labels"], dataRange: set.range }, ...set.labels)));

  const svg = h("svg", { className: ["blog-chart-svg"], width: "100%", height: scatterHeight, focusable: "false" }, ...nodes);
  const head = (axisSpec: ScatterChart["x"]) => `${axisSpec.metric}${axisSpec.unit ? `, ${axisSpec.unit}` : ""}`;
  const table = dataTable(lang, ["", head(chart.x), head(chart.y)], chart.points.map((point) => [point.label, formatX(point.x), formatY(point.y)]));
  return { panels: h("div", { className: ["blog-chart-panels"], dataCount: 1 }, h("div", { className: ["blog-chart-panel"] }, svg)), table };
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
