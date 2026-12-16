// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// CMS-033 (docs/user-journeys/cms.md): a chart in the editor shows as readers
// see it, and its data opens in place to be edited, on desktop, a phone and
// WebKit. Each test writes its own post.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { validPost } from "../fixtures";

const title = "Parakeet Ultra made 11% fewer errors than Parakeet v3 in English and 17% fewer in German.";
const chart = `\`\`\`chart
{
  "kind": "bar",
  "title": "${title}",
  "metric": "Word error rate",
  "unit": "%",
  "lowerIsBetter": true,
  "decimals": 2,
  "highlight": ["Parakeet Ultra"],
  "panels": [
    {
      "title": "English",
      "rows": [
        {"label": "Whisper large-v3-turbo", "value": 4.4},
        {"label": "Parakeet Ultra", "value": 4.63}
      ]
    },
    {
      "title": "German",
      "rows": [
        {"label": "Whisper large-v3-turbo", "value": 3.88},
        {"label": "Parakeet Ultra", "value": 3.96}
      ]
    }
  ],
  "source": "clemii benchmark, Apple MLX, measured Dec 16, 2026"
}
\`\`\``;

async function postWithChart(page: Page, project: string, markdown = validPost().markdown.replace("The speech model runs on your Mac.", chart)) {
  await page.goto("/__e2e/sign-in");
  await expect(page.getByRole("heading", { name: "Posts", exact: true })).toBeVisible();
  const slug = `chart-${project.replaceAll(" ", "-")}-${Date.now().toString(36)}`;
  const response = await page.request.post("/v1/posts", { data: validPost({ slug, keyword: slug.replaceAll("-", " "), markdown }) });
  expect(response.status()).toBe(201);
  const post = await response.json() as { id: string };
  await page.goto(`/posts/${post.id}`);
  return post;
}

const article = (page: Page) => page.getByRole("textbox", { name: "Article" });
const status = (page: Page) => page.getByRole("banner").locator("[aria-live]");
const data = (page: Page) => page.getByRole("textbox", { name: "Chart data (JSON)" });
/** Replaces a value on the JSON line that holds `line`, as an author types it. */
async function retype(page: Page, line: string, from: string, to: string) {
  // A click just after the value's last character (on a phone the line wraps, so End would not reach it).
  const row = data(page).locator(".cm-line", { hasText: line });
  await row.scrollIntoViewIfNeeded();
  const point = await row.evaluate((element, value) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let text = "";
    const nodes: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) { nodes.push(node as Text); text += node.textContent; }
    let end = text.lastIndexOf(value) + value.length;
    const node = nodes.find((candidate) => { if (end <= candidate.length) return true; end -= candidate.length; return false; })!;
    const range = document.createRange();
    range.setStart(node, end - 1);
    range.setEnd(node, end);
    const box = range.getBoundingClientRect();
    return { x: box.right - 1, y: box.top + box.height / 2 };
  }, from);
  await page.mouse.click(point.x, point.y);
  for (let step = 0; step < from.length; step++) await page.keyboard.press("Backspace");
  await page.keyboard.type(to);
}
const markdownOf = async (page: Page, id: string) => (await (await page.request.get(`/v1/posts/${id}`)).json() as { markdown: string }).markdown;
const drawing = (page: Page): Locator => article(page).getByRole("img", { name: title });

test("CMS-033 a chart shows as readers see it, and its data opens in place, is checked as it is typed and is saved as the chart", async ({ page }, testInfo) => {
  // Waits out the editor's three-second autosave twice by design.
  test.slow();
  const post = await postWithChart(page, testInfo.project.name);

  // The chart, drawn as on the website: named by its title, with its numbers as text and the data table.
  await expect(drawing(page)).toBeVisible();
  await expect(drawing(page)).toContainText("4.63");
  await expect(article(page).getByText("Show the data")).toBeVisible();
  await expect(data(page)).toHaveCount(0);
  // Other code blocks stay code: the chart's JSON is nowhere in the text.
  await expect(article(page).getByText('"kind": "bar"')).toHaveCount(0);

  // Its data opens in place, focused, with nothing to fix.
  await article(page).getByRole("button", { name: "Edit data" }).click();
  await expect(data(page)).toBeFocused();
  await expect(drawing(page)).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Problems with the chart data" }).getByRole("listitem")).toHaveCount(0);

  // A changed value redraws the chart, which keeps the focus on its toggle.
  await retype(page, '"Parakeet Ultra", "value": 4.63', "4.63", "4.1");
  await article(page).getByRole("button", { name: "Show chart" }).click();
  await expect(drawing(page)).toContainText("4.10");
  await expect(article(page).getByRole("button", { name: "Edit data" })).toBeFocused();
  // Saved as the chart, in its one spelling.
  await expect(status(page)).toHaveText("Draft - Saved", { timeout: 10_000 });
  expect(await markdownOf(page, post.id)).toContain('        {"label": "Parakeet Ultra", "value": 4.1}\n');

  // A value the contract refuses: marked where it is, named under the JSON, and the chart waits.
  await article(page).getByRole("button", { name: "Edit data" }).click();
  await retype(page, '"Parakeet Ultra", "value": 4.1', "4.1", "-4.1");
  const problems = page.getByRole("list", { name: "Problems with the chart data" });
  await expect(problems).toContainText("panels[0].rows[1].value must be 0 or more: bars grow from a zero baseline");
  await expect(data(page).locator(".cm-lintRange-error")).toHaveCount(1);
  await expect(data(page).locator(".cm-lintRange-error")).toHaveText("-4.1");
  // Pointed at, the mark explains itself beside the text, never over it (a click there stays in the JSON).
  const mark = data(page).locator(".cm-lintRange-error");
  await mark.hover();
  const tip = page.locator(".cm-tooltip-lint");
  await expect(tip).toContainText("must be 0 or more");
  const [markBox, tipBox] = [await mark.boundingBox(), await tip.boundingBox()];
  expect(markBox!.y + markBox!.height <= tipBox!.y + 1 || tipBox!.y + tipBox!.height <= markBox!.y + 1).toBe(true);
  await expect(article(page).getByRole("button", { name: "Show chart" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(data(page)).toBeVisible();

  // Text that is not JSON: one problem, at the place it stops. Nothing typed is lost.
  await retype(page, '"Parakeet Ultra", "value": -4.1', "-4.1", "-4.1,,");
  await expect(problems).toContainText("is not valid JSON");
  await expect(status(page)).toHaveText("Draft - Saved", { timeout: 10_000 });
  expect(await markdownOf(page, post.id)).toContain('{"label": "Parakeet Ultra", "value": -4.1,,}');

  // Opened again, a chart the contract refuses shows its data and the problem, not a broken drawing.
  await page.reload();
  await expect(data(page)).toBeVisible();
  await expect(problems).toContainText("is not valid JSON");
  await expect(drawing(page)).toHaveCount(0);
  // Fixed, it is a chart again.
  await retype(page, '"Parakeet Ultra", "value": -4.1,,', "-4.1,,", "3.9");
  await expect(problems.getByRole("listitem")).toHaveCount(0);
  await data(page).press("ControlOrMeta+Enter");
  await expect(drawing(page)).toContainText("3.90");
});

test("CMS-033 the chart fits the editor's column without scrolling sideways, also on a phone", async ({ page }, testInfo) => {
  await postWithChart(page, testInfo.project.name);
  await expect(drawing(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const [chartBox, articleBox] = [await drawing(page).boundingBox(), await article(page).boundingBox()];
  expect(chartBox!.x).toBeGreaterThanOrEqual(articleBox!.x - 1);
  expect(chartBox!.x + chartBox!.width).toBeLessThanOrEqual(articleBox!.x + articleBox!.width + 1);
});
