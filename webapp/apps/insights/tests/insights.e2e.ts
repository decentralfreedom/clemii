// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// INSIGHTS-001 to 006 (docs/user-journeys/insights.md) on desktop, phone and
// WebKit. With INSIGHTS_SCREENSHOTS=<folder>, each journey also saves what it saw.
import { expect, test, type Page } from "@playwright/test";

const shots = process.env.INSIGHTS_SCREENSHOTS;
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}-${test.info().project.name}.png`, fullPage: true });
};
const signIn = async (page: Page, to = "/") => page.goto(`/__e2e/sign-in?to=${encodeURIComponent(to)}`);
const unique = () => `${test.info().project.name}-${Date.now().toString(36)}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");

test("INSIGHTS-001 signed out, Insights shows only the GitHub sign-in and gives nothing away", async ({ page, request }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(401);
  await expect(page.getByRole("heading", { name: "clemii Insights" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in with GitHub" })).toHaveAttribute("href", "/auth/github?next=%2F");
  expect(await page.locator("script").count()).toBe(0);
  await shot(page, "sign-in");
  for (const path of ["/api/v1/dashboard", "/api/v1/links", "/assets/index.js", "/links"]) {
    expect((await request.get(path)).status()).toBe(401);
  }
  expect(await (await request.get("/api/v1/dashboard")).json()).toEqual({ error: { code: "unauthorized", message: "Sign in first." } });
});

test("INSIGHTS-002 the dashboard: KPIs in funnel order against the period before, each opening its own page", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  const tiles = page.locator("[data-kpi]");
  await expect(tiles).toHaveCount(5);
  expect(await tiles.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-kpi")))).toEqual(["pageviews", "downloadClicks", "uniqueDownloads", "filesDelivered", "installs"]);
  const pageviews = page.locator('[data-kpi="pageviews"]');
  await expect(pageviews).toContainText(/^Page views[\s\S]*\d[\d,]*[\s\S]*vs [\d,]+ before[\s\S]*US Pacific days$/);
  await expect(page.locator('[data-kpi="installs"]')).toContainText("per day");
  await expect(page.locator('[data-kpi="installs"]')).toContainText("UTC days");
  await expect(page.locator('[data-kpi="uniqueDownloads"]')).toContainText("Not counted yet");
  // Funnel order, every step named with its days.
  await expect(page.locator("[data-step]")).toHaveCount(4);
  await expect(page.locator('[data-step="downloadClicks"]')).toContainText("per 100 page views");
  await expect(page.locator('[data-step="installs"]')).toContainText("No rate");
  // Every block says what it cannot count.
  for (const block of ["funnel", "sources", "deliveries", "installs", "versions", "posts", "annotations"]) {
    await expect(page.locator(`[data-block="${block}"]`)).toContainText("Limits.");
  }
  await expect(page.locator('[data-block="sources"] [data-source="direct"]')).toContainText("Not counted yet");
  await expect(page.locator('[data-block="versions"] [data-release="0.1.0-alpha.14"]')).toContainText("days");
  await expect(page.locator('[data-block="installs"]')).toContainText("Product Hunt launch");
  await shot(page, "dashboard");

  // A legend entry hides and shows its series; the numbers are a table away.
  const legend = page.locator('[data-block="sources"]').getByRole("button", { name: "Product Hunt" });
  await expect(legend).toHaveAttribute("aria-pressed", "true");
  await legend.click();
  await expect(legend).toHaveAttribute("aria-pressed", "false");
  await page.locator('[data-block="sources"]').getByText("Show the data").click();
  await expect(page.locator('[data-block="sources"] table').first()).toBeVisible();

  // A tile opens its metric with the period before dashed over it.
  await pageviews.click();
  await expect(page).toHaveURL(/\/metrics\/pageviews$/);
  await expect(page.getByRole("heading", { name: "Page views", level: 1 })).toBeVisible();
  await expect(page.getByText("Previous period", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: /^Page views per day\./ })).toBeVisible();
  await shot(page, "metric");
  await page.getByRole("link", { name: "Dashboard" }).first().click();
  await expect(page).toHaveURL(/\/$/);
});

test("INSIGHTS-003 the date range and the comparison apply to every block and stay in the address", async ({ page }) => {
  await signIn(page);
  const value = page.locator('[data-kpi="pageviews"] .tabular').first();
  const week = await value.textContent();
  await page.getByRole("radio", { name: "Last 30 days" }).click();
  await expect(page).toHaveURL(/\?range=30d$/);
  await expect(value).not.toHaveText(week!);
  await page.getByLabel("Compare to previous period").uncheck();
  await expect(page).toHaveURL(/range=30d&compare=off/);
  await page.locator('[data-kpi="installs"]').click();
  await expect(page).toHaveURL(/\/metrics\/installs\?range=30d&compare=off$/);
  await expect(page.getByText("Previous period", { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("radio", { name: "Last 30 days" })).toHaveAttribute("data-state", "on");
  await page.getByRole("button", { name: /Custom/ }).click();
  await page.getByLabel("From", { exact: true }).fill("2026-11-01");
  await page.getByLabel("To", { exact: true }).fill("2026-11-14");
  await page.getByRole("button", { name: "Show these days" }).click();
  await expect(page).toHaveURL(/range=custom&from=2026-11-01&to=2026-11-14/);
  await expect(page.getByRole("button", { name: /1 Nov to 14 Nov 2026/ })).toBeVisible();
});

test("INSIGHTS-004 before the update counter is live, its blocks say so and the website's still show", async ({ page, baseURL }) => {
  const other = baseURL!.replace(/:(\d+)$/, (_match, port: string) => `:${Number(port) + 1}`);
  await page.goto(`${other}/__e2e/sign-in`);
  const message = "No data yet: counting starts when the update counter is live.";
  await expect(page.locator('[data-kpi="installs"]')).toContainText(message);
  await expect(page.locator('[data-kpi="filesDelivered"]')).toContainText(message);
  for (const block of ["deliveries", "installs", "versions"]) await expect(page.locator(`[data-block="${block}"]`)).toContainText(message);
  await expect(page.locator('[data-kpi="pageviews"]')).toContainText("vs");
  await expect(page.locator('[data-source="counter"]')).toContainText(message);
  await shot(page, "no-data-yet");
});

test("INSIGHTS-005 a new link with the CMS's rules, its short link copied, then archived", async ({ page, context, browserName }) => {
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page, "/links");
  await expect(page.getByRole("heading", { name: "Links", level: 1 })).toBeVisible();
  await expect(page.locator('[data-link="ph"]').filter({ visible: true })).toContainText("go.clemii.com/ph");
  const campaign = `journey-${unique()}`;
  const code = `j-${unique()}`.slice(0, 40);

  await page.getByRole("button", { name: "New link" }).click();
  const dialog = page.getByRole("dialog", { name: "New link" });
  // The shared rules first: a place, who for a creator, lowercase tags.
  await dialog.getByRole("button", { name: "Make link" }).click();
  await expect(dialog.getByText("Choose where the link is shared.")).toBeVisible();
  await dialog.getByLabel("Name").fill("Anna's video");
  await dialog.getByRole("combobox", { name: "Shared on" }).click();
  await page.getByRole("option", { name: "Creator" }).click();
  await dialog.getByLabel("Campaign").fill("Launch 2026");
  await expect(dialog.getByText("A link for creator names who shares it", { exact: false })).toBeVisible();
  await dialog.getByLabel("Creator").fill("creator-anna");
  await expect(dialog.getByText("Lowercase words joined by hyphens, e.g. launch-2026-12.")).toBeVisible();
  await dialog.getByLabel("Campaign").fill(campaign);
  await dialog.getByLabel("Short code (optional)").fill(code);
  await expect(dialog).toContainText(`utm_source=creator-anna, utm_medium=social, utm_campaign=${campaign}`);
  await shot(page, "new-link");
  await dialog.getByRole("button", { name: "Make link" }).click();

  const ready = page.getByRole("dialog", { name: "Your link is ready" });
  await expect(ready).toContainText(`go.clemii.com/${code}`);
  await shot(page, "link-ready");
  await ready.getByRole("button", { name: "Copy the short link" }).click();
  await expect(page.getByText("Copied.", { exact: true })).toBeVisible();
  if (browserName === "chromium") expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`https://go.clemii.com/${code}`);
  await ready.getByRole("button", { name: "Done" }).click();

  const row = page.locator(`[data-link="${code}"]`).filter({ visible: true });
  await expect(row).toContainText(`go.clemii.com/${code}`);
  // The same code again is refused with the CMS's reason.
  await page.getByRole("button", { name: "New link" }).click();
  await dialog.getByLabel("Name").fill("Copy");
  await dialog.getByRole("combobox", { name: "Shared on" }).click();
  await page.getByRole("option", { name: "Reddit" }).click();
  await dialog.getByLabel("Campaign").fill(`${campaign}-again`);
  await dialog.getByLabel("Short code (optional)").fill(code);
  await dialog.getByRole("button", { name: "Make link" }).click();
  await expect(dialog.getByRole("alert")).toContainText("short codes are never reused");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await row.getByRole("button", { name: `Archive "Anna's video"` }).click();
  await expect(page.getByRole("alertdialog")).toContainText(`go.clemii.com/${code} keeps leading to the website`);
  await page.getByRole("alertdialog").getByRole("button", { name: "Archive" }).click();
  await expect(page.locator(`[data-link="${code}"]`)).toHaveCount(0);
  await page.getByLabel("Show archived").check();
  await expect(page.locator(`[data-link="${code}"]`).filter({ visible: true })).toContainText("Archived");
});

test("INSIGHTS-006 the owner adds, edits and deletes an annotation, and it marks the charts", async ({ page }) => {
  await signIn(page);
  const block = page.locator('[data-block="annotations"]');
  const title = `Journey ${unique()}`.slice(0, 70);
  const yesterday = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  await block.getByLabel("Day (UTC)").first().fill(yesterday);
  await block.getByLabel("What happened").first().fill(title);
  await block.getByRole("button", { name: "Add annotation" }).click();
  await expect(block.getByRole("list", { name: "Annotations" })).toContainText(title);
  await expect(page.locator('[data-block="installs"]')).toContainText(title);
  await block.getByRole("button", { name: `Edit "${title}"` }).click();
  await block.getByLabel("What happened").nth(1).fill(`${title} edited`);
  await block.getByRole("button", { name: "Save" }).click();
  await expect(block.getByRole("list", { name: "Annotations" })).toContainText(`${title} edited`);
  await block.getByRole("button", { name: `Delete "${title} edited"` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(block.getByRole("list", { name: "Annotations" })).not.toContainText(title);
});

for (const timezoneId of ["America/Los_Angeles", "Europe/Berlin", "Pacific/Auckland"]) {
  test.describe(`in ${timezoneId}`, () => {
    test.use({ timezoneId });

    test(`INSIGHTS-007 an annotation on 13 December reads and sits on 13 December (${timezoneId})`, async ({ page }) => {
      const title = `Day check ${unique()} ${timezoneId.split("/")[1]}`.slice(0, 70);
      await signIn(page);
      const block = page.locator('[data-block="annotations"]');
      await block.getByLabel("Day (UTC)").first().fill("2026-12-13");
      await block.getByLabel("What happened").first().fill(title);
      await block.getByRole("button", { name: "Add annotation" }).click();
      await expect(block.getByRole("listitem").filter({ hasText: title })).toContainText("13 Dec 2026");

      // A chart of 10 to 16 December: the range header, the axis, the marker and the list all say 13 December.
      await page.goto("/metrics/pageviews?range=custom&from=2026-12-10&to=2026-12-16");
      await expect(page.getByText("10 Dec to 16 Dec 2026 (UTC)", { exact: false })).toBeVisible();
      const chart = page.locator('[data-block="metric"]');
      await expect(chart.getByText(`13 Dec: ${title}`)).toBeVisible();
      const tick = chart.locator(".recharts-cartesian-axis-tick text").filter({ hasText: /^13 Dec$/ });
      await expect(tick).toHaveCount(1);
      const markers = chart.locator(".recharts-reference-line-line");
      const tickX = Number(await tick.getAttribute("x"));
      const markerXs = await markers.evaluateAll((lines) => lines.map((line) => Number(line.getAttribute("x1"))));
      expect(markerXs.some((x) => Math.abs(x - tickX) < 1)).toBe(true);
      await chart.getByText("Show the data").click();
      await expect(chart.getByRole("rowheader", { name: "13 Dec 2026" })).toBeVisible();

      await page.goto("/");
      await block.getByRole("button", { name: `Delete "${title}"` }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
      await expect(block.getByRole("list", { name: "Annotations" })).not.toContainText(title);
    });
  });
}
