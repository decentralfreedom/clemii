// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Syntax highlighting for article code blocks, done once when the article is
// rendered: the reader gets coloured spans and no highlighting JavaScript.
// Only the languages the blog writes about are loaded; any other fence stays plain.
import { createHighlighterCore, type HighlighterCore, type ThemeRegistration } from "@shikijs/core";
import { createOnigurumaEngine } from "@shikijs/engine-oniguruma";
import javascript from "@shikijs/langs/javascript";
import json from "@shikijs/langs/json";
import python from "@shikijs/langs/python";
import shellscript from "@shikijs/langs/shellscript";
import shellsession from "@shikijs/langs/shellsession";
import swift from "@shikijs/langs/swift";
import typescript from "@shikijs/langs/typescript";

type HastNode = { type: string; tagName?: string; properties?: Record<string, unknown>; value?: string; children?: HastNode[] };

type Grammar = "swift" | "shellscript" | "shellsession" | "typescript" | "javascript" | "json" | "python";

/** Fence languages the blog highlights: the grammar and the label shown above the block. */
const fenceLanguages: Record<string, { grammar: Grammar; label: string }> = {
  swift: { grammar: "swift", label: "Swift" },
  bash: { grammar: "shellscript", label: "Terminal" },
  sh: { grammar: "shellscript", label: "Terminal" },
  shell: { grammar: "shellscript", label: "Terminal" },
  zsh: { grammar: "shellscript", label: "Terminal" },
  console: { grammar: "shellsession", label: "Terminal" },
  typescript: { grammar: "typescript", label: "TypeScript" },
  ts: { grammar: "typescript", label: "TypeScript" },
  javascript: { grammar: "javascript", label: "JavaScript" },
  js: { grammar: "javascript", label: "JavaScript" },
  json: { grammar: "json", label: "JSON" },
  python: { grammar: "python", label: "Python" },
  py: { grammar: "python", label: "Python" },
};

/** A fence's language as the blog knows it; undefined for plain text, unknown or missing languages. */
export function codeLanguage(lang: string | null | undefined) {
  return lang ? fenceLanguages[lang.toLowerCase()] : undefined;
}

/**
 * The token colours, on the code block's grey (--prose-code-bg, #f4f5f6) and the
 * white of other pages; highlight.test.ts holds every one to WCAG AA (4.5:1) on both.
 * The foreground is the prose text colour, so unhighlighted code looks as before.
 */
export const codeColors = {
  foreground: "#394047",
  comment: "#68707a",
  keyword: "#8839b0",
  string: "#2b7339",
  constant: "#a14a0c",
  function: "#2459a8",
  type: "#0b6e7a",
} as const;

export const codeTheme: ThemeRegistration = {
  name: "clemii-light",
  type: "light",
  colors: { "editor.foreground": codeColors.foreground, "editor.background": "#f4f5f6" },
  settings: [
    { settings: { foreground: codeColors.foreground } },
    { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: codeColors.comment, fontStyle: "italic" } },
    { scope: ["keyword", "storage", "keyword.control"], settings: { foreground: codeColors.keyword } },
    // Operators and punctuation stay quiet.
    { scope: ["keyword.operator", "punctuation"], settings: { foreground: codeColors.foreground } },
    { scope: ["string", "punctuation.definition.string"], settings: { foreground: codeColors.string } },
    // A shell command's arguments are words, not strings: only quoted text is coloured.
    { scope: ["string.unquoted.argument"], settings: { foreground: codeColors.foreground } },
    { scope: ["constant.numeric", "constant.language", "constant.character", "constant.other.option", "support.constant", "variable.other.normal.shell", "variable.other.special.shell"], settings: { foreground: codeColors.constant } },
    { scope: ["entity.name.function", "support.function", "entity.name.command"], settings: { foreground: codeColors.function } },
    { scope: ["entity.name.type", "entity.name.class", "entity.other.inherited-class", "support.type", "support.class", "entity.name.namespace"], settings: { foreground: codeColors.type } },
    { scope: ["punctuation.support.type.property-name"], settings: { foreground: codeColors.type } },
    // Code inside a string (Swift's \(value), a template's ${value}) and parameter labels read as plain code.
    // Swift's grammar scopes a call's argument labels like its method name, so neither is coloured.
    { scope: ["meta.embedded", "meta.template.expression", "variable.parameter entity.name.function", "support.function.any-method"], settings: { foreground: codeColors.foreground } },
    { scope: ["entity.other.prompt-prefix", "punctuation.separator.prompt", "meta.output"], settings: { foreground: codeColors.comment } },
  ],
};

let highlighter: Promise<HighlighterCore> | undefined;

/** The highlighter, created on first use and shared by every render in the process. */
export function codeHighlighter() {
  highlighter ??= createHighlighterCore({
    engine: createOnigurumaEngine(import("@shikijs/engine-oniguruma/wasm-inlined")),
    langs: [swift, shellscript, shellsession, typescript, javascript, json, python],
    themes: [codeTheme],
  });
  return highlighter;
}

/**
 * Colours a code block's text as hast: a span per coloured token, plain text for the
 * rest, lines joined by newlines as before, so the block's text (and what the copy
 * button copies) is exactly the code. Returns undefined when the language is not one the
 * blog highlights or the grammar fails, and the caller keeps the plain block.
 */
export function highlightCode(highlighter: HighlighterCore, code: string, lang: string | null | undefined): HastNode[] | undefined {
  const language = codeLanguage(lang);
  if (!language) return;
  let lines;
  try {
    lines = highlighter.codeToTokens(code, { lang: language.grammar, theme: codeTheme.name! }).tokens;
  } catch {
    return;
  }
  const nodes: HastNode[] = [];
  const pushText = (value: string) => {
    const last = nodes.at(-1);
    if (last?.type === "text") last.value += value;
    else nodes.push({ type: "text", value });
  };
  lines.forEach((tokens, index) => {
    if (index > 0) pushText("\n");
    for (const token of tokens) {
      const color = token.color?.toLowerCase();
      const italic = ((token.fontStyle ?? 0) & 1) === 1;
      if (!token.content.trim() || ((!color || color === codeColors.foreground) && !italic)) { pushText(token.content); continue; }
      const style = [color && color !== codeColors.foreground ? `color:${color}` : "", italic ? "font-style:italic" : ""].filter(Boolean).join(";");
      const last = nodes.at(-1);
      // Neighbouring tokens of one colour become one span.
      if (last?.tagName === "span" && last.properties?.style === style) last.children![0]!.value += token.content;
      else nodes.push({ type: "element", tagName: "span", properties: { style }, children: [{ type: "text", value: token.content }] });
    }
  });
  return nodes;
}
