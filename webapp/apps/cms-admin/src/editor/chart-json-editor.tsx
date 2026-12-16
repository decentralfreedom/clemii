// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A chart's JSON in CodeMirror 6: highlighted as JSON, with the article
// contract's problems marked where they are and listed under it. Loaded only
// when an author opens a chart's data (chart-card.tsx), so the editor does not
// carry it otherwise. Uncontrolled after mount; changes flow out via onChange,
// and a change from elsewhere (undo in the article) flows back in.
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { linter, type Diagnostic } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, tooltips } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { checkChart, type ChartProblem } from "./chart-data";

const theme = EditorView.theme({
  "&": { fontSize: "13.5px", backgroundColor: "var(--editor-chart-code-bg)", borderRadius: "6px", border: "1px solid var(--editor-chart-code-border)" },
  "&.cm-focused": { outline: "2px solid var(--green)", outlineOffset: "1px" },
  ".cm-scroller": { fontFamily: "Consolas, \"Liberation Mono\", Menlo, Courier, monospace", lineHeight: "1.6", maxHeight: "60vh" },
  ".cm-content": { padding: "12px 0", caretColor: "var(--editor-chart-code-text)", color: "var(--editor-chart-code-text)" },
  ".cm-line": { padding: "0 14px" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "var(--editor-chart-code-selection)" },
});

/** Where each problem the contract finds sits in the text; problems without a place are listed under the editor only. */
export const diagnosticsOf = (source: string): Diagnostic[] => checkChart(source).problems.flatMap((problem) => (problem.from === undefined
  ? []
  : [{ from: problem.from, to: Math.max(problem.to ?? problem.from, problem.from), severity: "error" as const, message: problem.message }]));

// Typing in the JSON is the JSON editor's business: the article editor around it never sees these events.
const ownEvents = ["keydown", "keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut", "compositionstart", "compositionupdate", "compositionend", "drop", "dragover"];

export default function ChartJsonEditor({ value, problems, onChange, onDone }: {
  value: string; problems: ChartProblem[]; onChange: (value: string) => void; onDone: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const callbacks = useRef({ onChange, onDone });
  callbacks.current = { onChange, onDone };
  const listId = useRef(`chart-problems-${Math.random().toString(36).slice(2)}`);

  useEffect(() => {
    const element = frame.current!;
    const stop = (event: Event) => event.stopPropagation();
    for (const type of ownEvents) element.addEventListener(type, stop);
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          keymap.of([
            // Escape, or Mod-Enter, shows the chart again (when the data is a chart).
            { key: "Escape", run: () => { callbacks.current.onDone(); return true; } },
            { key: "Mod-Enter", run: () => { callbacks.current.onDone(); return true; } },
            ...defaultKeymap, ...historyKeymap,
          ]),
          json(),
          syntaxHighlighting(defaultHighlightStyle),
          linter((current) => diagnosticsOf(current.state.doc.toString()), { delay: 250 }),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": "Chart data (JSON)", "aria-multiline": "true", "aria-describedby": listId.current }),
          EditorView.updateListener.of((update) => { if (update.docChanged) callbacks.current.onChange(update.state.doc.toString()); }),
          // A problem's tooltip lives outside the article editor: inside it, WebKit drew it over the
          // text it explains, and a click on it put the cursor in the article, not in the JSON.
          tooltips({ parent: document.body }),
          theme,
        ],
      }),
    });
    view.current = editor;
    editor.focus();
    return () => {
      for (const type of ownEvents) element.removeEventListener(type, stop);
      editor.destroy();
      view.current = null;
    };
    // The document is set once; later values come from the editor itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A change made outside (undo in the article) replaces the text here.
  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.doc.toString() !== value) editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } });
  }, [value]);

  return (
    <div ref={frame} className="editor-chart-data">
      <div ref={host} />
      <ul id={listId.current} className="editor-chart-problems" aria-live="polite" aria-label="Problems with the chart data">
        {problems.map((problem) => <li key={`${problem.from}-${problem.message}`}>{problem.message}</li>)}
      </ul>
    </div>
  );
}
