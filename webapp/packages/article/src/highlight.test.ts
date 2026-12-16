// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { parseFragment } from "parse5";
import { renderArticle, type FrontMatter } from "./article.ts";
import { codeColors } from "./highlight.ts";

const front = (lang: "en" | "de"): FrontMatter => ({
  title: "Dictate on a Mac without the cloud: a step-by-step guide", description: "x".repeat(150), slug: "code", lang,
  keyword: "code", secondaryKeywords: [], type: "how-to", cluster: "speech-models", author: "clemens-kressmann",
  published: "2026-12-01", updated: "2026-12-01", imageAlt: "Code in an article", schema: ["BlogPosting"], draft: false,
});
const render = async (fences: string, lang: "en" | "de" = "en") => (await renderArticle(
  { front: front(lang), body: `# Code\n\n## Steps\n\n${fences}\n## ${lang === "de" ? "Häufige Fragen" : "Frequently asked questions"}\n\nNone.\n` },
  { knownPaths: new Set(), loadImage: async () => undefined },
)).post.html;

type Node = { nodeName: string; value?: string; childNodes?: Node[] };
const textOf = (node: Node): string => node.nodeName === "#text" ? node.value! : (node.childNodes ?? []).map(textOf).join("");
/** The text a reader copies: each pre's text, parsed as a browser parses it (tags dropped, entities decoded). */
const codeText = (html: string) => {
  const pres: string[] = [];
  const walk = (node: Node) => node.nodeName === "pre" ? pres.push(textOf(node)) : node.childNodes?.forEach(walk);
  walk(parseFragment(html) as Node);
  return pres;
};

const swift = 'import Foundation\n\n// Ask for the microphone first.\nlet greeting = "Hello, \\(name)"\nfunc listen(for seconds: Int = 5) -> Bool { true }';
const bash = 'brew install --cask clemii # the app\necho "$HOME" > /tmp/out.txt';

describe("highlighting code blocks", () => {
  test("a Swift block gets coloured token spans and its label, and keeps its exact text", async () => {
    const html = await render(`\`\`\`swift\n${swift}\n\`\`\`\n`);
    expect(html).toContain('<div class="blog-code"><span class="blog-code-lang">Swift</span><pre><code class="language-swift">');
    expect(html).toContain(`<span style="color:${codeColors.keyword}">import</span>`);
    expect(html).toContain(`<span style="color:${codeColors.keyword}">let</span>`);
    expect(html).toContain(`<span style="color:${codeColors.comment};font-style:italic">// Ask for the microphone first.</span>`);
    expect(html).toContain(`<span style="color:${codeColors.function}">listen</span>`);
    expect(html).toContain(`<span style="color:${codeColors.type}">Int</span>`);
    expect(html).toContain(`<span style="color:${codeColors.constant}">5</span>`);
    expect(html).toMatch(new RegExp(`<span style="color:${codeColors.string}">"Hello, `));
    // No class or style on the block itself: the article's CSS keeps its background, font and scrolling.
    expect(html).not.toContain("<pre ");
    expect(codeText(html)).toEqual([`${swift}\n`]);
  });

  test("shell fences are labelled Terminal in both languages and highlight commands, options and strings", async () => {
    for (const fence of ["bash", "sh", "zsh", "shell"]) {
      const html = await render(`\`\`\`${fence}\n${bash}\n\`\`\`\n`);
      expect(html).toContain('<span class="blog-code-lang">Terminal</span>');
      expect(html).toContain(`<span style="color:${codeColors.function}">brew</span>`);
      expect(html).toContain(`<span style="color:${codeColors.constant}">--cask</span>`);
      expect(codeText(html)).toEqual([`${bash}\n`]);
    }
    expect(await render("```console\n$ killall corespeechd\n```\n", "de")).toContain('<span class="blog-code-lang">Terminal</span>');
  });

  test("the other languages the blog writes about get their labels", async () => {
    for (const [fence, label] of [["ts", "TypeScript"], ["typescript", "TypeScript"], ["js", "JavaScript"], ["json", "JSON"], ["py", "Python"], ["Python", "Python"]]) {
      const html = await render(`\`\`\`${fence}\nconst value = 1\n\`\`\`\n`);
      expect(html).toContain(`<span class="blog-code-lang">${label}</span>`);
    }
  });

  test("unknown, plain and missing languages stay plain, unlabelled and render without problems", async () => {
    for (const fence of ["", "text", "plaintext", "brainfuck", "rust"]) {
      const { post, problems } = await renderArticle(
        { front: front("en"), body: `# Code\n\n## Steps\n\n\`\`\`${fence}\nlet x = "a" // b\n\`\`\`\n\n## Frequently asked questions\n\nNone.\n` },
        { knownPaths: new Set(), loadImage: async () => undefined },
      );
      expect(problems).toEqual([]);
      expect(post.html).not.toContain("blog-code-lang");
      expect(post.html).not.toContain("style=");
      expect(codeText(post.html)).toEqual(['let x = "a" // b\n']);
    }
  });

  test("chart fences are never highlighted, valid or broken", async () => {
    const broken = '{"kind": "bar", "title": 1}';
    const html = await render(`\`\`\`chart\n${broken}\n\`\`\`\n`);
    expect(html).toContain('<div class="blog-code"><pre><code class="language-chart">');
    expect(html).not.toContain("style=");
    expect(codeText(html)).toEqual([`${broken}\n`]);
  });
});

// WCAG 2 relative luminance and contrast ratio.
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
};

test("every token colour meets WCAG AA (4.5:1) on the code block's grey and on white", async () => {
  const css = await Bun.file(new URL("./article.css", import.meta.url)).text();
  const codeBackground = /--prose-code-bg:\s*(#[0-9a-f]{6})/i.exec(css)![1]!;
  expect(codeBackground).toBe("#f4f5f6");
  for (const [name, color] of Object.entries(codeColors)) {
    for (const background of [codeBackground, "#ffffff"]) {
      expect(contrast(color, background), `${name} ${color} on ${background}`).toBeGreaterThanOrEqual(4.5);
    }
  }
});
