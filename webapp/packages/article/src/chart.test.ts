// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { renderArticle, type FrontMatter } from "./article.ts";
import { readArticle, writeArticle } from "./blocks.ts";
import { chartHtml, formatChart, niceTicks, parseChart, wrapLabel } from "./chart.ts";

const bar = {
  kind: "bar",
  title: "Parakeet Ultra made 11% fewer errors than Parakeet v3 in English and 17% fewer in German.",
  metric: "Word error rate",
  unit: "%",
  subtitle: "100 FLEURS clips per language, MacBook Pro M5",
  lowerIsBetter: true,
  decimals: 2,
  highlight: ["Parakeet Ultra"],
  panels: [
    { title: "English", rows: [{ label: "Whisper large-v3-turbo", value: 4.4 }, { label: "Parakeet Ultra", value: 4.63 }, { label: "Parakeet v3", value: 5.21 }] },
    { title: "German", rows: [{ label: "Whisper large-v3-turbo", value: 3.88 }, { label: "Parakeet Ultra", value: 3.96 }, { label: "Parakeet v3", value: 4.77 }] },
  ],
  notes: ["Parakeet v2 transcribes English only."],
  source: "clemii benchmark, Apple MLX, measured Nov 29 and Dec 16, 2026",
};

const scatter = {
  kind: "scatter",
  title: "Parakeet Ultra is both the fastest and the most accurate model we measured.",
  subtitle: "100 FLEURS clips in English, MacBook Pro M5",
  x: { metric: "Speed", unit: "x real time", decimals: 0 },
  y: { metric: "Word error rate", unit: "%", lowerIsBetter: true, decimals: 2 },
  highlight: ["Parakeet Ultra"],
  points: [
    { label: "Parakeet Ultra", x: 118, y: 4.63 },
    { label: "Parakeet v3", x: 104, y: 5.21 },
    { label: "Whisper large-v3-turbo", x: 41, y: 4.4 },
    { label: "Whisper small", x: 77, y: 8.9 },
  ],
  source: "clemii benchmark, Apple MLX, measured Dec 16, 2026",
};

const withChange = (base: object, change: (copy: any) => void) => {
  const copy = structuredClone(base);
  change(copy);
  return JSON.stringify(copy);
};

describe("the chart block contract", () => {
  test("a bar chart is read and written in one canonical spelling", () => {
    const { chart, problems } = parseChart(JSON.stringify(bar));
    expect(problems).toBeUndefined();
    expect(formatChart(chart!)).toBe(`{
  "kind": "bar",
  "title": "Parakeet Ultra made 11% fewer errors than Parakeet v3 in English and 17% fewer in German.",
  "metric": "Word error rate",
  "unit": "%",
  "subtitle": "100 FLEURS clips per language, MacBook Pro M5",
  "lowerIsBetter": true,
  "decimals": 2,
  "highlight": ["Parakeet Ultra"],
  "panels": [
    {
      "title": "English",
      "rows": [
        {"label": "Whisper large-v3-turbo", "value": 4.4},
        {"label": "Parakeet Ultra", "value": 4.63},
        {"label": "Parakeet v3", "value": 5.21}
      ]
    },
    {
      "title": "German",
      "rows": [
        {"label": "Whisper large-v3-turbo", "value": 3.88},
        {"label": "Parakeet Ultra", "value": 3.96},
        {"label": "Parakeet v3", "value": 4.77}
      ]
    }
  ],
  "notes": ["Parakeet v2 transcribes English only."],
  "source": "clemii benchmark, Apple MLX, measured Nov 29 and Dec 16, 2026"
}`);
  });

  test("a scatter chart is read and written in one canonical spelling", () => {
    const { chart } = parseChart(JSON.stringify(scatter));
    expect(formatChart(chart!)).toContain(`  "x": {"metric": "Speed", "unit": "x real time", "decimals": 0},
  "y": {"metric": "Word error rate", "unit": "%", "lowerIsBetter": true, "decimals": 2},
  "highlight": ["Parakeet Ultra"],
  "points": [
    {"label": "Parakeet Ultra", "x": 118, "y": 4.63},`);
  });

  test("key order and spacing do not matter; the canonical spelling is a fixed point", () => {
    const shuffled = `{"source": "${bar.source}", "panels": [{"rows": [{"value": 1, "label": "A"}, {"value": 2, "label": "B"}]}],
      "metric":"Errors",   "title": "${bar.title}", "kind": "bar"}`;
    const { chart } = parseChart(shuffled);
    expect(Object.keys(chart!)).toEqual(["kind", "title", "metric", "panels", "source"]);
    const canonical = formatChart(chart!);
    expect(formatChart(parseChart(canonical).chart!)).toBe(canonical);
    expect(parseChart(canonical).chart).toEqual(chart!);
  });

  test("long notes get a line each", () => {
    const notes = ["Parakeet v2 transcribes English only, so its German row stays empty.", "All runs used the same clips."];
    expect(formatChart(parseChart(withChange(bar, (c) => { c.notes = notes; })).chart!))
      .toContain(`  "notes": [\n    "${notes[0]}",\n    "${notes[1]}"\n  ],`);
  });

  const invalid: Array<[string, string, string]> = [
    ["broken JSON", "{\"kind\": \"bar\",", "is not valid JSON ("],
    ["an array", "[]", "must be a JSON object"],
    ["an unknown kind", withChange(bar, (c) => { c.kind = "pie"; }), 'kind must be "bar" or "scatter"'],
    ["an unknown key", withChange(bar, (c) => { c.colour = "red"; }), 'has unknown keys: "colour"'],
    ["an unknown key in a row", withChange(bar, (c) => { c.panels[0].rows[0].color = "red"; }), 'panels[0].rows[0] has unknown keys: "color"'],
    ["a title without a period", withChange(bar, (c) => { c.title = "Parakeet Ultra made fewer errors"; }), "title must be one sentence ending with a period"],
    ["a title of two sentences", withChange(bar, (c) => { c.title = "Parakeet Ultra wins. It is fast too."; }), "title must be one sentence ending with a period"],
    ["a short title", withChange(bar, (c) => { c.title = "Fewer errors."; }), "title must be at least 20 characters"],
    ["a title on two lines", withChange(bar, (c) => { c.title = "Parakeet Ultra made\nfewer errors."; }), "title must be one line"],
    ["no panels", withChange(bar, (c) => { c.panels = []; }), "panels needs 1 to 6 panels"],
    ["seven panels", withChange(bar, (c) => { c.panels = Array.from({ length: 7 }, (_, index) => ({ ...c.panels[0], title: `P${index}` })); }), "panels needs 1 to 6 panels"],
    ["one row", withChange(bar, (c) => { c.panels[0].rows = [c.panels[0].rows[0]]; }), "panels[0].rows needs 2 to 12 rows"],
    ["thirteen rows", withChange(bar, (c) => { c.panels[0].rows = Array.from({ length: 13 }, (_, index) => ({ label: `R${index}`, value: index })); }), "panels[0].rows needs 2 to 12 rows"],
    ["a value that is text", withChange(bar, (c) => { c.panels[0].rows[1].value = "4.63"; }), "panels[0].rows[1].value must be a number"],
    ["an infinite value", JSON.stringify(bar).replace("4.63", "1e999"), "panels[0].rows[1].value"],
    ["a negative bar", withChange(bar, (c) => { c.panels[1].rows[0].value = -1; }), "panels[1].rows[0].value must be 0 or more"],
    ["a highlight that is no row", withChange(bar, (c) => { c.highlight = ["Parakeet Mega"]; }), 'highlight[0] "Parakeet Mega" is not the label of any row'],
    ["panels without titles", withChange(bar, (c) => { delete c.panels[1].title; }), "panels[1].title is required when a chart has several panels"],
    ["two panels with one title", withChange(bar, (c) => { c.panels[1].title = "English"; }), 'panels[1].title "English" names two panels'],
    ["a label twice in a panel", withChange(bar, (c) => { c.panels[0].rows[1].label = "Whisper large-v3-turbo"; }), 'panels[0].rows[1].label "Whisper large-v3-turbo" appears twice'],
    ["five decimals", withChange(bar, (c) => { c.decimals = 5; }), "decimals must be 0 to 4"],
    ["a missing source", withChange(bar, (c) => { delete c.source; }), "source"],
    ["an empty metric", withChange(bar, (c) => { c.metric = ""; }), "metric must not be empty"],
    ["a label too long", withChange(bar, (c) => { c.panels[0].rows[0].label = "x".repeat(41); }), "panels[0].rows[0].label must be at most 40 characters"],
    ["one point", withChange(scatter, (c) => { c.points = [c.points[0]]; }), "points needs 2 to 20 points"],
    ["a scatter highlight that is no point", withChange(scatter, (c) => { c.highlight = ["Nobody"]; }), 'highlight[0] "Nobody" is not the label of any point'],
    ["an unknown axis key", withChange(scatter, (c) => { c.x.min = 0; }), 'x has unknown keys: "min"'],
    ["a point twice", withChange(scatter, (c) => { c.points[1].label = "Parakeet Ultra"; }), 'points[1].label "Parakeet Ultra" appears twice'],
    ["a bar key in a scatter chart", withChange(scatter, (c) => { c.panels = []; }), 'has unknown keys: "panels"'],
  ];
  for (const [what, source, message] of invalid) {
    test(`refuses ${what}`, () => {
      const { chart, problems } = parseChart(source);
      expect(chart).toBeUndefined();
      expect(problems!.join("\n")).toContain(message);
    });
  }

  test("abbreviations inside an action title are no second sentence", () => {
    for (const title of [
      "Lokale Modelle wie z. B. Parakeet Ultra machen weniger Fehler als die Cloud.",
      "Parakeet Ultra beats Whisper vs. Apple Speech, e.g. on German clips.",
      "Lokale Modelle sind ca. 3 Mal schneller als u. a. Whisper in der Cloud.",
    ]) expect(parseChart(withChange(bar, (c) => { c.title = title; })).problems).toBeUndefined();
  });

  test("long labels wrap to the panel at spaces", () => {
    expect(wrapLabel("Whisper large-v3-turbo", 200, 14, false)).toEqual(["Whisper large-v3-turbo"]);
    expect(wrapLabel("Apple Speech with on-device recognition only", 200, 14, true)).toEqual(["Apple Speech with", "on-device recognition only"]);
  });

  test("ticks are round steps that cover the values", () => {
    expect(niceTicks(41, 118, 6).ticks).toEqual([40, 60, 80, 100, 120]);
    // The tightest round bounds, with the lowest tick labelled on the axis: not 2 to 12.
    expect(niceTicks(4.4, 10.67, 8)).toEqual({ ticks: [4, 5, 6, 7, 8, 9, 10, 11], step: 1 });
    expect(niceTicks(4.4, 8.9, 8)).toEqual({ ticks: [4, 5, 6, 7, 8, 9], step: 1 });
    expect(niceTicks(0.12, 0.31, 6).ticks).toEqual([0.1, 0.15, 0.2, 0.25, 0.3, 0.35]);
    expect(niceTicks(22.7, 99.1, 6).ticks).toEqual([20, 40, 60, 80, 100]);
  });
});

describe("charts as blocks", () => {
  const markdown = (json: string) => `# A title\n\nText.\n\n\`\`\`chart\n${json}\n\`\`\`\n`;

  test("a chart reads as a chart block and is written back in its canonical spelling", () => {
    const { article } = readArticle(markdown(JSON.stringify(bar)));
    expect(article!.blocks[1]).toEqual({ type: "chart", chart: parseChart(JSON.stringify(bar)).chart! });
    const written = writeArticle(article!);
    expect(written).toBe(markdown(formatChart(parseChart(JSON.stringify(bar)).chart!)));
    expect(readArticle(written).article).toEqual(article!);
    expect(writeArticle(readArticle(written).article!)).toBe(written);
  });

  test("a chart that breaks the contract stays a code block, unchanged", () => {
    const broken = '{"kind": "bar", "title": "Too short"}';
    const { article } = readArticle(markdown(broken));
    expect(article!.blocks[1]).toEqual({ type: "code", language: "chart", code: broken });
    expect(writeArticle(article!)).toBe(markdown(broken));
  });
});

describe("rendering a chart", () => {
  const front = (lang: "en" | "de"): FrontMatter => ({
    title: "Dictate on a Mac without the cloud: a step-by-step guide", description: "x".repeat(150), slug: "charts", lang,
    keyword: "charts", secondaryKeywords: [], type: "comparison", cluster: "speech-models", author: "clemens-kressmann",
    published: "2026-12-01", updated: "2026-12-01", imageAlt: "A chart of speech models", schema: ["BlogPosting"], draft: false,
  });
  const body = (charts: string[], faq = "Frequently asked questions") => `# Charts\n\n## Results\n\n${charts.map((chart) => `\`\`\`chart\n${chart}\n\`\`\`\n\n`).join("")}## ${faq}\n\nNone.\n`;
  const render = (lang: "en" | "de", charts: string[]) => renderArticle({ front: front(lang), body: body(charts, lang === "de" ? "Häufige Fragen" : undefined) },
    { knownPaths: new Set(), loadImage: async () => undefined });

  test("a chart renders as a labelled figure with inline SVG text and a data table, without a copy button", async () => {
    const { post, problems } = await render("en", [JSON.stringify(bar), JSON.stringify(scatter)]);
    expect(problems).toEqual([]);
    const { html } = post;
    expect(html).not.toContain("blog-code");
    expect(html).toContain('<figure class="blog-chart" id="blog-chart-1" data-chart="bar"><figcaption class="blog-chart-head"><p class="blog-chart-title" id="blog-chart-1-title">Parakeet Ultra made 11% fewer errors');
    expect(html).toContain('<p class="blog-chart-subtitle" id="blog-chart-1-subtitle"><strong>Word error rate,</strong> %, lower is better · 100 FLEURS clips per language, MacBook Pro M5</p>');
    expect(html).toContain('<div class="blog-chart-plot" role="img" aria-labelledby="blog-chart-1-title" aria-describedby="blog-chart-1-subtitle">');
    expect(html).toContain('<div class="blog-chart-panels" data-count="2"><div class="blog-chart-panel"><p class="blog-chart-panel-title">English</p><svg class="blog-chart-svg" width="100%"');
    // Real text: every label and value, the highlight marked, values at the bar ends.
    expect(html).toContain('<text class="blog-chart-label is-highlight" x="0" y="70">Parakeet Ultra</text>');
    expect(html).toMatch(/<text class="blog-chart-value is-highlight" x="[\d.]+%" dx="6" y="[\d.]+">4\.63<\/text>/);
    expect(html).toContain('<p><span class="blog-chart-foot-label">Note:</span> Parakeet v2 transcribes English only.</p>');
    expect(html).toContain('<p><span class="blog-chart-foot-label">Source:</span> clemii benchmark, Apple MLX, measured Nov 29 and Dec 16, 2026</p>');
    expect(html).toContain('<details class="blog-chart-data"><summary>Show the data</summary><table><thead><tr><th scope="col">Word error rate, %</th><th scope="col">English</th><th scope="col">German</th></tr></thead>');
    expect(html).toContain('<tr><th scope="row">Parakeet Ultra</th><td>4.63</td><td>3.96</td></tr>');
    // The scatter plot: axis titles with the metric bold, highlight points and labels.
    expect(html).toContain('<figure class="blog-chart" id="blog-chart-2" data-chart="scatter">');
    expect(html).toContain('<tspan class="blog-chart-strong">Word error rate,</tspan> %, lower is better</text>');
    expect(html).toMatch(/<circle class="blog-chart-point is-highlight" cx="97.5%" cy="[\d.]+" r="7" transform="translate\(-13.3 0\)"><\/circle>/);
    expect(html).toContain('<tr><th scope="row">Parakeet Ultra</th><td>118</td><td>4.63</td></tr>');
    // The chart's JSON is not counted as reading time, nor rendered as code.
    expect(html).not.toContain("&#x22;kind&#x22;");
    expect(post.readingMinutes).toBe(1);
  });

  test("chartHtml is the HTML the article page serves for the chart", async () => {
    const { post } = await render("en", [JSON.stringify(scatter)]);
    expect(post.html).toContain(chartHtml(parseChart(JSON.stringify(scatter)).chart!, "en", "blog-chart-1"));
  });

  test("German charts use German words and decimal commas", async () => {
    const { post } = await render("de", [JSON.stringify(bar)]);
    expect(post.html).toContain("<summary>Daten anzeigen</summary>");
    expect(post.html).toContain('<span class="blog-chart-foot-label">Quelle:</span>');
    expect(post.html).toContain("%, niedriger ist besser");
    expect(post.html).toContain("<td>4,63</td>");
  });

  test("author text is escaped", async () => {
    const { post } = await render("en", [withChange(bar, (c) => { c.panels[0].rows[0].label = "<script>x</script>"; })]);
    expect(post.html).not.toContain("<script>");
    expect(post.html).toContain("&#x3C;script>x&#x3C;/script>");
  });

  test("an invalid chart is a problem named by its title and position, and previews as code", async () => {
    const { post, problems } = await render("en", [JSON.stringify(bar), withChange(scatter, (c) => { c.points = [c.points[0]]; })]);
    expect(problems).toEqual(['chart 2 ("Parakeet Ultra is both the fastest and t..."): points needs 2 to 20 points']);
    expect(post.html).toContain('<pre><code class="language-chart">');
    const broken = await render("en", ["{oops"]);
    expect(broken.problems[0]).toStartWith("chart 1: is not valid JSON (");
  });

  test("the em dash and banned phrase checks read chart text", async () => {
    const { problems } = await render("en", [withChange(bar, (c) => { c.source = "clemii benchmark \u2014 Apple MLX"; })]);
    expect(problems).toContain("contains an em dash; use commas or periods");
  });
});
