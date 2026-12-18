// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A chart in the article, as readers see it: drawn by the website's own renderer
// (@clemii/article/chart) and styled by article.css, inside a shadow root so the
// admin's styles and the article's never meet. "Edit data" turns the card into
// its JSON in place (chart-json-editor.tsx, loaded only then); "Show chart" draws
// it again. JSON the contract refuses stays open, with the contract's problems.
import articleCss from "@clemii/article/article.css?raw";
import { chartHtml } from "@clemii/article/chart";
import type { BlogLanguage } from "@clemii/article/taxonomy";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { useLexicalNodeSelection } from "@lexical/react/useLexicalNodeSelection";
import { mergeRegister } from "@lexical/utils";
import {
  $createParagraphNode, $getNodeByKey, $getSelection, $isNodeSelection, CLICK_COMMAND, COMMAND_PRIORITY_LOW, KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND, KEY_ENTER_COMMAND, type NodeKey,
} from "lexical";
import { BarChart3, Braces } from "lucide-react";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LoadingIndicator } from "@/components/ui/loading-indicator";
import { cn } from "@/lib/utils";
import { checkChart, initialView, showChart as shownChart } from "./chart-data";
import type { ChartNode } from "./nodes";

const ChartJsonEditor = lazy(() => import("./chart-json-editor"));

// The page around an article, as the website and the preview frame set it (article-preview.tsx).
const shadowCss = `:host { display: block;
  --color-ink: #1f201e; --color-muted: #686963; --color-soft: #a7a8a1; --color-canvas: #fff;
  --font-sans: "SF Pro Text", -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif; }
${articleCss}`;

/** The chart as the website draws it, in a shadow root of its own. */
function ChartDrawing({ html }: { html: string }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: "open" });
    // Escaped by the renderer (rehype-stringify), as on the website.
    root.innerHTML = `<style>${shadowCss}</style><div class="article-prose">${html}</div>`;
  }, [html]);
  return <div ref={host} className="editor-chart-drawing" />;
}

export function ChartCard({ nodeKey, source, lang }: { nodeKey: NodeKey; source: string; lang: BlogLanguage }) {
  const [editor] = useLexicalComposerContext();
  const [selected, setSelected, clearSelection] = useLexicalNodeSelection(nodeKey);
  const check = useMemo(() => checkChart(source), [source]);
  // Each chart keeps its own view; one the contract refuses opens as its JSON.
  const [editing, setEditing] = useState(() => initialView(source) === "data");
  const card = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  const setSource = (next: string) => editor.update(() => { ($getNodeByKey(nodeKey) as ChartNode | null)?.setSource(next); });
  const showChart = () => {
    const shown = shownChart(source);
    if (!shown) return;
    // Back to the one spelling every chart is saved in.
    if (shown.source !== source) setSource(shown.source);
    returnFocus.current = true;
    setEditing(false);
  };

  // The toggle keeps the focus when the view changes under it.
  useEffect(() => {
    if (returnFocus.current) { returnFocus.current = false; toggle.current?.focus(); }
  }, [editing]);

  useEffect(() => mergeRegister(
    editor.registerCommand(CLICK_COMMAND, (event) => {
      if (!card.current?.contains(event.target as Node)) return false;
      // The JSON editor and the buttons keep their own focus; a click on the chart selects the card.
      if ((event.target as HTMLElement).closest(".cm-editor, button")) return false;
      if (!event.shiftKey) clearSelection();
      setSelected(true);
      return true;
    }, COMMAND_PRIORITY_LOW),
    ...[KEY_BACKSPACE_COMMAND, KEY_DELETE_COMMAND].map((command) => editor.registerCommand(command, (event) => {
      if (!selected || !$isNodeSelection($getSelection())) return false;
      event.preventDefault();
      $getNodeByKey(nodeKey)?.remove();
      return true;
    }, COMMAND_PRIORITY_LOW)),
    editor.registerCommand(KEY_ENTER_COMMAND, (event) => {
      if (!selected || !$isNodeSelection($getSelection())) return false;
      event?.preventDefault();
      const paragraph = $createParagraphNode();
      $getNodeByKey(nodeKey)?.insertAfter(paragraph);
      paragraph.select();
      return true;
    }, COMMAND_PRIORITY_LOW),
  ), [editor, nodeKey, selected, setSelected, clearSelection]);

  const html = useMemo(() => (check.chart ? chartHtml(check.chart, lang, `editor-chart-${nodeKey}`) : ""), [check, lang, nodeKey]);

  return (
    <figure
      ref={card}
      data-selected={selected || undefined}
      data-view={editing ? "data" : "chart"}
      className={cn("editor-chart-card not-kg-prose", selected && "is-selected")}
    >
      <div className="editor-chart-bar">
        {editing && !check.chart && <span className="editor-chart-state" id={`chart-${nodeKey}-state`}>Fix the data to show the chart</span>}
        <button
          ref={toggle}
          type="button"
          className="editor-chart-toggle"
          aria-describedby={editing && !check.chart ? `chart-${nodeKey}-state` : undefined}
          disabled={editing && !check.chart}
          onClick={() => { if (editing) showChart(); else { clearSelection(); setEditing(true); } }}
        >
          {editing ? <BarChart3 aria-hidden /> : <Braces aria-hidden />}
          {editing ? "Show chart" : "Edit data"}
        </button>
      </div>
      {editing ? (
        <Suspense fallback={<div role="status" aria-label="Loading the data editor" className="editor-chart-loading"><LoadingIndicator size="md" /></div>}>
          <ChartJsonEditor value={source} problems={check.problems} onChange={setSource} onDone={showChart} />
        </Suspense>
      ) : <ChartDrawing html={html} />}
    </figure>
  );
}
