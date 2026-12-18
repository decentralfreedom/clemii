// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The editor shows an article as nodes and hands it back as the same blocks,
// so opening an article in the editor and saving it changes nothing.
import { expect, test } from "bun:test";
import { readArticle, writeArticle, type Block } from "@clemii/article/blocks";
import { createHeadlessEditor } from "@lexical/headless";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { $getBlocks, $setBlocks } from "./blocks";
import { $isChartNode, articleNodes } from "./nodes";

const article = `# How to dictate on a Mac without the cloud

> [!TLDR]
> Short and clear.
>
> - Local dictation keeps **your voice** on the Mac.
> - It needs the internet *once*, for the model.

Local dictation keeps your voice on your Mac. Read more on [the *home* page](/ "clemii") with \`code\`, ~~old~~ and a\\
hard break.

## How does it work?

1. Open **System Settings**.
2. Choose *Keyboard*.
   - Turn on dictation.
   - Pick a [shortcut](https://support.apple.com/guide/mac-help/mh40584/mac).
     1. Deeper still.
3. Speak.

Later steps:

5. A list that starts at five.

Notes:

- A loose list.

- With space between its items.

Checks:

- [x] Model downloaded
- [ ] Microphone allowed

![The dictation settings on a Mac](media/dictate-without-cloud/settings.png "Where the setting lives")

![No caption here](media/dictate-without-cloud/plain.png)

| Tool | Runs locally | Price |
| :--- | :---: | ---: |
| clemii | **yes** | free |
| Other | no, see [why](/) | 10 $ |

\`\`\`sh
defaults read com.apple.speech

  indented --flag
\`\`\`

\`\`\`
no language
\`\`\`

\`\`\`chart
{
  "kind": "bar",
  "title": "Local dictation finished every clip faster than the cloud service.",
  "metric": "Time to text",
  "unit": "s",
  "highlight": ["clemii"],
  "panels": [
    {
      "rows": [
        {"label": "clemii", "value": 0.4},
        {"label": "Cloud", "value": 1.2}
      ]
    }
  ],
  "source": "clemii test, Dec 2026"
}
\`\`\`

\`\`\`chart
{"kind": "bar", "title": "A chart the contract refuses stays code"}
\`\`\`

> Speech stays on the *device*.

---

## Frequently asked questions

### Does it need the internet?

Only to download the model once.
`;

function editor() {
  return createHeadlessEditor({ namespace: "test", nodes: articleNodes, onError: (error) => { throw error; } });
}

/** Blocks through the editor: set, then read back. */
test("the sample is an article blocks can hold", () => {
  expect(readArticle(article).unsupported).toBeUndefined();
});

function through(blocks: Block[]) {
  const lexical = editor();
  lexical.update(() => $setBlocks(blocks), { discrete: true });
  return lexical.read(() => $getBlocks());
}

test("every kind of block survives the editor unchanged", () => {
  const { blocks } = readArticle(article).article!;
  expect(new Set(blocks.map((block) => block.type))).toEqual(new Set(["summary", "paragraph", "heading", "list", "image", "table", "code", "chart", "quote", "divider"]));
  expect(through(blocks)).toEqual(blocks);
  expect(writeArticle({ title: "How to dictate on a Mac without the cloud", blocks: through(blocks) })).toBe(writeArticle(readArticle(article).article!));
});

test("the editor's state survives being stored and loaded", () => {
  const { blocks } = readArticle(article).article!;
  const first = editor();
  first.update(() => $setBlocks(blocks), { discrete: true });
  const second = editor();
  second.setEditorState(second.parseEditorState(JSON.stringify(first.getEditorState())));
  expect(second.read(() => $getBlocks())).toEqual(blocks);
});

test("an empty article is one empty paragraph to write in, and reads as no blocks", () => {
  const lexical = editor();
  lexical.update(() => $setBlocks([]), { discrete: true });
  expect(lexical.read(() => $getRoot().getChildrenSize())).toBe(1);
  expect(lexical.read(() => $getBlocks())).toEqual([]);
});

test("what an author types into the nodes comes back as blocks", () => {
  const lexical = editor();
  lexical.update(() => $setBlocks(readArticle("- First\n- Second").article!.blocks), { discrete: true });
  lexical.update(() => {
    const bold = $createTextNode("bold start ");
    bold.toggleFormat("bold");
    $getRoot().append($createParagraphNode().append(bold, $createTextNode("and plain.")), $createParagraphNode());
  }, { discrete: true });
  const blocks = lexical.read(() => $getBlocks());
  expect(blocks.at(-1)).toEqual({ type: "paragraph", content: [{ text: "bold", bold: true }, { text: " " }, { text: "start", bold: true }, { text: " and plain." }] });
  expect(writeArticle({ title: "", blocks: [blocks.at(-1)!] })).toBe("**bold start** and plain.\n");
});

test("a chart is one chart node holding its JSON, whichever view the card shows, and is saved in its canonical spelling", () => {
  const { blocks } = readArticle(article).article!;
  const lexical = editor();
  lexical.update(() => $setBlocks(blocks), { discrete: true });
  const charts = lexical.read(() => $getRoot().getChildren().filter($isChartNode).map((node) => node.getSource()));
  // The valid chart and the code block the contract refuses are both chart cards.
  expect(charts).toHaveLength(2);
  expect(charts[1]).toBe('{"kind": "bar", "title": "A chart the contract refuses stays code"}');
  // An author edits the valid chart's data, keys out of order and on one line.
  const { source: _source, ...rest } = JSON.parse(charts[0]!) as Record<string, unknown>;
  const edited = JSON.stringify({ source: "clemii test, Dec 2026, rerun", ...rest });
  lexical.update(() => { $getRoot().getChildren().filter($isChartNode)[0]!.setSource(edited); }, { discrete: true });
  const saved = writeArticle({ title: "How to dictate on a Mac without the cloud", blocks: lexical.read(() => $getBlocks()) });
  expect(saved).toContain('```chart\n{\n  "kind": "bar",');
  expect(saved).toContain('  "source": "clemii test, Dec 2026, rerun"\n}\n```');
  // The refused one is saved word for word, as typed.
  expect(saved).toContain('```chart\n{"kind": "bar", "title": "A chart the contract refuses stays code"}\n```');
  // Read again, it is the same article: nothing was lost or reordered.
  expect(readArticle(saved).article!.blocks).toEqual(lexical.read(() => $getBlocks()));
});

test("other code blocks stay code blocks", () => {
  const lexical = editor();
  lexical.update(() => $setBlocks(readArticle("```json\n{\"kind\": \"bar\"}\n```").article!.blocks), { discrete: true });
  expect(lexical.read(() => $getRoot().getChildren().some($isChartNode))).toBe(false);
  expect(lexical.read(() => $getBlocks())).toEqual([{ type: "code", language: "json", code: '{"kind": "bar"}' }]);
});
