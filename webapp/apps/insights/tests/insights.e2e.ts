// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// INSIGHTS-001 to 007 (docs/user-journeys/insights.md) on desktop, phone and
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

test("INSIGHTS-002 the dashboard: the period in short, KPIs in funnel order against the period before, each opening its own page", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  // Thirty days, compared, by default; the summary leads with download clicks and never splits installs by source.
  await expect(page.getByRole("radio", { name: "Last 30 days" })).toHaveAttribute("data-state", "on");
  await expect(page.getByLabel("Compare to previous period")).toBeChecked();
  const summary = page.locator('[data-block="summary"]');
  await expect(summary.locator('[data-fact="headline"]')).toContainText(/^Download clicks are (up|down) [\d.,]+% \([+−][\d,]+\) against the previous 30 days: [\d,]+ against [\d,]+\.$/);
  // Today's fixture periods start before sources were recorded: no source is named the top one.
  await expect(summary.locator('[data-fact="sources"]')).toContainText(/^No source is named yet: sources are recorded from 18 Dec 2026/);
  await expect(page.locator('[data-block="sources"] [aria-label="Most download clicks"]')).toHaveCount(0);
  await expect(summary.locator('[data-fact="installs"]')).toContainText("Installs cannot be split by source");
  await expect(summary.locator('[data-fact="installs"]')).toContainText(/a day on average, .* on \d+ \w{3} .*update downloads started/);
  await expect(summary.locator('[data-fact="annotation"]')).toContainText("Product Hunt launch");
  await expect(summary).toContainText("Limits.");
  const tiles = page.locator("[data-kpi]");
  await expect(tiles).toHaveCount(6);
  expect(await tiles.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-kpi")))).toEqual(["pageviews", "downloadClicks", "uniqueDownloads", "filesDelivered", "installs", "updates"]);
  const pageviews = page.locator('[data-kpi="pageviews"]');
  await expect(pageviews).toContainText(/^Page views[\s\S]*\d[\d,]*[\s\S]*vs [\d,]+ before[\s\S]*US Pacific days$/);
  await expect(page.locator('[data-kpi="installs"]')).toContainText("per day");
  // The fixture's update counter switched to US Pacific days 5 days before yesterday: its tiles name both.
  await expect(page.locator('[data-kpi="installs"] [data-days]')).toHaveText(/^\d+ \w{3} to \d+ \w{3} 20\d\d, UTC days to \d+ \w{3}, US Pacific from \d+ \w{3}$/);
  // Active installs: the period's average per day and the latest counted day's own number.
  await expect(page.locator('[data-kpi="installs"] [data-latest-day]')).toHaveText(/^Latest day, \d+ \w{3}: [\d,]+$/);
  await expect(page.locator('[data-kpi="updates"]')).toContainText(/^Updates[\s\S]*downloads started[\s\S]*\d[\s\S]*UTC days to \d+ \w{3}, US Pacific from \d+ \w{3}$/);
  await expect(page.locator('[data-kpi="uniqueDownloads"]')).toContainText("Not counted yet");
  // Funnel order, every step named with its days.
  await expect(page.locator("[data-step]")).toHaveCount(4);
  await expect(page.locator('[data-step="downloadClicks"]')).toContainText("per 100 page views");
  await expect(page.locator('[data-step="installs"]')).toContainText("No rate");
  await expect(page.locator('[data-block="funnel"] [data-fact="leak"]')).toContainText("The biggest drop: from page views to download clicks");
  // Clicks to files: a rate over the counter's US Pacific days only, never its UTC days; files partly UTC, so no bar against page views.
  await expect(page.locator('[data-step="filesDelivered"]')).toContainText(/[\d.]+ per 100 clicks .* · \d+ \w{3} to \d+ \w{3} 20\d\d, the days both were counted/);
  await expect(page.locator('[data-step="filesDelivered"]')).not.toContainText("No rate: different day boundaries");
  await expect(page.locator('[data-step="filesDelivered"] [data-not-to-scale]')).toHaveText("Not to scale: partly UTC days");
  // Downloads to installs: clicks join files and installs from the counter's first US Pacific day; its UTC days are named in the table.
  const deliveries = page.locator('[data-block="deliveries"]');
  expect(await deliveries.locator('[aria-label="Series"] button').allTextContents()).toEqual(["Download clicks", "Files downloaded", "Active installs"]);
  await expect(deliveries.locator('[data-fact="clicks-elsewhere"]')).toContainText(/^Download clicks are drawn from \d+ \w{3}: before that, files and installs were counted on UTC days\./);
  await expect(deliveries.locator('[data-fact="clicks-elsewhere"]').getByRole("link", { name: "Where downloads come from" })).toHaveAttribute("href", "#sources");
  // The tooltip names each day's hours: the first day of the range is a UTC day, the last a US Pacific day.
  const plot = deliveries.locator(".recharts-wrapper").first();
  await plot.scrollIntoViewIfNeeded();
  const box = (await plot.boundingBox())!;
  const tooltip = deliveries.locator(".recharts-tooltip-wrapper");
  await page.mouse.move(box.x + 60, box.y + box.height / 2);
  await page.mouse.move(box.x + 52, box.y + box.height / 2);
  await expect(tooltip).toContainText(/\d+ \w{3} 20\d\d · UTC/);
  await page.mouse.move(box.x + box.width - 20, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width - 12, box.y + box.height / 2);
  await expect(tooltip).toContainText(/\d+ \w{3} 20\d\d · US Pacific/);
  await expect(deliveries.locator("table")).toContainText("(UTC)");
  await expect(deliveries.locator("table")).toContainText("(US Pacific)");
  // Every block says what it cannot count.
  for (const block of ["funnel", "sources", "deliveries", "installs", "updates", "versions", "posts", "annotations"]) {
    await expect(page.locator(`[data-block="${block}"]`)).toContainText("Limits.");
  }
  await expect(page.locator('[data-block="sources"] [data-source="direct"]')).toContainText(/\d/);
  await expect(page.locator('[data-block="versions"] [data-release="0.1.0-alpha.14"]')).toContainText("days");
  await expect(page.locator('[data-block="installs"]')).toContainText("Product Hunt launch");
  // One version order everywhere, newest first.
  for (const block of ["installs", "versions"]) {
    const names = await page.locator(`[data-block="${block}"] [aria-label="Series"] button`).allTextContents();
    expect(names.slice(0, 3)).toEqual(["alpha 14", "alpha 13", "alpha 12"]);
  }
  // Updates per day: by the version they update to, in the same order and colours, DMGs apart, each day's total in the table.
  const updates = page.locator('[data-block="updates"]');
  await expect(updates).toContainText("Update downloads started (ZIP or delta), by the version they update to; not installs.");
  expect((await updates.locator('[aria-label="Series"] button').allTextContents()).slice(0, 3)).toEqual(["alpha 14", "alpha 13", "Other versions"]);
  const colour = (block: string, name: string) => page.locator(`[data-block="${block}"] [aria-label="Series"]`).getByRole("button", { name }).locator("span").first().evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(await colour("updates", "alpha 13")).toBe(await colour("installs", "alpha 13"));
  await expect(updates.locator('[data-fact="updates-total"]')).toHaveText(/^Latest day, \d+ \w{3}: ([\d,]+|<5) update downloads started; [\d,]+ over the 30 days counted\.$/);
  await updates.getByText("Show the data").click();
  await expect(updates.locator("table thead")).toContainText("Update downloads");
  await expect(page.locator('[data-block="installs"] [data-fact="latest-installs"]')).toContainText(/^Latest day, \d+ \w{3}: [\d,]+ active installs; on average [\d,]+ a day\.$/);
  await shot(page, "dashboard");

  // A legend entry hides and shows its series; the numbers are a table away.
  const legend = page.locator('[data-block="sources"]').getByRole("button", { name: "Product Hunt" });
  await expect(legend).toHaveAttribute("aria-pressed", "true");
  await legend.click();
  await expect(legend).toHaveAttribute("aria-pressed", "false");
  await page.locator('[data-block="sources"]').getByText("Show the data").click();
  await expect(page.locator('[data-block="sources"] table').first()).toBeVisible();
  // The same table as a file, with what the page shows ("<5" stays "<5").
  const [file] = await Promise.all([page.waitForEvent("download"), page.locator('[data-block="sources"]').getByRole("button", { name: "Download as CSV" }).click()]);
  expect(file.suggestedFilename()).toBe("downloads-by-source-per-day.csv");
  const csv = await (await file.createReadStream()).toArray().then((chunks) => Buffer.concat(chunks).toString("utf8"));
  expect(csv.split("\r\n")[0]).toBe("Day,Source unknown,Product Hunt,Search,Direct,Articles,Other sources,Hidden together");
  expect(csv).not.toMatch(/,[1-4](,|\r)/);
  // Each block has an address.
  await expect(page.locator("section#sources")).toHaveCount(1);
  // The annotations say what happened around them.
  await expect(page.locator('[data-block="annotations"] [data-impact]').first()).toContainText(/Download clicks: [\d,<]+ (on the day|in the \d days from it), against [\d,<]+ (the day before|in the \d days before) \(US Pacific days\)/);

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
  const month = await value.textContent();
  await page.getByRole("radio", { name: "Last 7 days" }).click();
  await expect(page).toHaveURL(/\?range=7d$/);
  await expect(value).not.toHaveText(month!);
  await page.getByLabel("Compare to previous period").uncheck();
  await expect(page).toHaveURL(/range=7d&compare=off/);
  await page.locator('[data-kpi="installs"]').click();
  await expect(page).toHaveURL(/\/metrics\/installs\?range=7d&compare=off$/);
  await expect(page.getByText("Previous period", { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("radio", { name: "Last 7 days" })).toHaveAttribute("data-state", "on");
  await page.getByRole("button", { name: /Custom/ }).click();
  await page.getByLabel("From", { exact: true }).fill("2026-11-01");
  await page.getByLabel("To", { exact: true }).fill("2026-11-14");
  await page.getByRole("button", { name: "Show these days" }).click();
  await expect(page).toHaveURL(/range=custom&from=2026-11-01&to=2026-11-14/);
  await expect(page.getByRole("button", { name: /1 Nov to 14 Nov 2026/ })).toBeVisible();

  // A link to a block opens the page at that block, with its range.
  await page.goto("/?range=7d#versions");
  await expect(page.locator("#versions")).toBeInViewport();
  await expect(page.getByRole("radio", { name: "Last 7 days" })).toHaveAttribute("data-state", "on");
});

test("INSIGHTS-004 before the update counter is live, its blocks say so and the website's still show", async ({ page, baseURL }) => {
  const other = baseURL!.replace(/:(\d+)$/, (_match, port: string) => `:${Number(port) + 1}`);
  await page.goto(`${other}/__e2e/sign-in`);
  const message = "No data yet: counting starts when the update counter is live.";
  await expect(page.locator('[data-kpi="installs"]')).toContainText(message);
  await expect(page.locator('[data-kpi="filesDelivered"]')).toContainText(message);
  await expect(page.locator('[data-kpi="updates"]')).toContainText(message);
  for (const block of ["deliveries", "installs", "updates", "versions"]) await expect(page.locator(`[data-block="${block}"]`)).toContainText(message);
  await expect(page.locator('[data-kpi="pageviews"]')).toContainText("vs");
  await expect(page.locator('[data-source="counter"]')).toContainText(message);
  // No counter answered, so no UTC days are claimed: its tiles name the reporting days.
  await expect(page.locator('[data-kpi="installs"] [data-days]')).toHaveText("US Pacific days");
  await expect(page.locator('[data-block="summary"] [data-fact="installs"]')).toContainText(message);
  await shot(page, "no-data-yet");
});

test("INSIGHTS-008 a period that starts before counting began shows its counted days, labelled, without a comparison", async ({ page, baseURL }) => {
  // The fresh install (tests/fixtures.ts, freshStart): the website counted from 27 days before yesterday, the counter only yesterday.
  const fresh = baseURL!.replace(/:(\d+)$/, (_match, port: string) => `:${Number(port) + 2}`);
  await page.goto(`${fresh}/__e2e/sign-in`);
  const reason = "No comparison: the previous period was before counting started.";
  await expect(page.getByRole("radio", { name: "Last 30 days" })).toHaveAttribute("data-state", "on");
  for (const id of ["pageviews", "downloadClicks", "filesDelivered", "installs", "updates"]) {
    const tile = page.locator(`[data-kpi="${id}"]`);
    // A number (or <5), never the dash, with why it is not compared and exactly the days it covers.
    await expect(tile.locator(".tabular").first()).toHaveText(/^([\d,]+|<5)$/);
    await expect(tile.locator("[data-no-comparison]")).toHaveText(reason);
    await expect(tile.locator("[data-days]")).toHaveText(id === "pageviews" || id === "downloadClicks"
      ? /^\d+ \w{3} to \d+ \w{3} 20\d\d, US Pacific days; counting started \d+ \w{3}$/
      : /^\d+ \w{3} 20\d\d, UTC days; counting started \d+ \w{3}$/);
  }
  const summary = page.locator('[data-block="summary"]');
  await expect(summary.locator('[data-fact="headline"]')).toContainText(/^[\d,]+ download clicks in the 28 days counted, \d+ \w{3} to \d+ \w{3} 20\d\d\./);
  await expect(summary.locator('[data-fact="no-comparison"]')).toHaveText(reason);
  // The funnel has its numbers; files are counted on other days than page views, so their bar is not drawn to scale.
  await expect(page.locator('[data-block="funnel"]')).not.toContainText("No numbers for these days yet.");
  await expect(page.locator('[data-step="filesDelivered"] [data-not-to-scale]')).toBeVisible();
  await expect(page.locator('[data-step="filesDelivered"]')).toContainText("No rate: different day boundaries (US Pacific and UTC)");
  await expect(page.locator('[data-step="filesDelivered"]')).toContainText(/UTC days; counting started/);
  await expect(page.locator('[data-block="sources"]')).toContainText(reason);
  await shot(page, "fresh-install");
  // The metric page: the whole period on the axis, the counted days in words.
  await page.locator('[data-kpi="pageviews"]').click();
  await expect(page.locator('[data-block="metric"]')).toContainText("counting started");
  await expect(page.locator("[data-no-comparison]")).toHaveText(reason);
  // Not compared, so no period before is drawn either.
  await expect(page.getByText("Previous period", { exact: true })).toHaveCount(0);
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
  await block.getByLabel("Day", { exact: true }).first().fill(yesterday);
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
      await block.getByLabel("Day", { exact: true }).first().fill("2026-12-13");
      await block.getByLabel("What happened").first().fill(title);
      await block.getByRole("button", { name: "Add annotation" }).click();
      await expect(block.getByRole("listitem").filter({ hasText: title })).toContainText("13 Dec 2026");

      // A chart of 10 to 16 December: the range header, the axis, the marker and the list all say 13 December.
      await page.goto("/metrics/pageviews?range=custom&from=2026-12-10&to=2026-12-16");
      await expect(page.getByText("10 Dec to 16 Dec 2026 (US Pacific)", { exact: false })).toBeVisible();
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
