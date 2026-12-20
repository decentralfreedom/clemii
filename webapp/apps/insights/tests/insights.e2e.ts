// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// INSIGHTS-001 to 011 (docs/user-journeys/insights.md) on desktop, phone and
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

test("INSIGHTS-002 the dashboard: headline numbers over one chart, their caveats behind info buttons, each opening its own page", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  // Thirty days, compared, by default; one line names the period, its one time zone and how far the data goes.
  await expect(page.getByRole("radio", { name: "Last 30 days" })).toHaveAttribute("data-state", "on");
  await expect(page.getByLabel("Compare to previous period")).toBeChecked();
  await expect(page.locator("[data-period]")).toHaveText(/^\d+ \w{3} to \d+ \w{3} 20\d\d · US Pacific days · vs \d+ \w{3} to \d+ \w{3} 20\d\d · Data to \d+ \w{3}/);
  // Nothing on the page opens inside it: caveats and tables are popovers and dialogs over it.
  expect(await page.locator("details").count()).toBe(0);
  // The headline numbers: the app's, then the website's, apart; a number not counted yet is left out.
  expect(await page.locator("[data-group]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-group")))).toEqual(["app", "website"]);
  const stats = page.locator("[data-kpi]");
  expect(await stats.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-kpi")))).toEqual(["installs", "updates", "filesDelivered", "pageviews", "downloadClicks"]);
  // Active installs lead and fill the chart: the latest counted day's number, with the period's average per day.
  const installs = page.locator('[data-kpi="installs"]');
  await expect(installs.getByRole("button", { name: /^Active installs/ })).toHaveAttribute("aria-pressed", "true");
  await expect(installs.locator("[data-value]")).toHaveText(/^([\d,]+|<5)$/);
  await expect(installs.locator("[data-latest-day]")).toHaveText(/^\d+ \w{3} · avg [\d,]+$/);
  await expect(page.locator("#main-chart")).toHaveAttribute("data-chart", "installs");
  await expect(page.locator('[data-kpi="pageviews"]')).toContainText(/^Page views[\d,]+[+−][\d.]+%$/);
  // A number's days and limits are behind its info button, reachable by keyboard. The fixture's update counter switched to US Pacific days 5 days before yesterday: its numbers name both.
  await installs.getByRole("button", { name: "About Active installs" }).focus();
  await page.keyboard.press("Enter");
  const about = page.getByRole("dialog", { name: "About Active installs" });
  await expect(about.locator("[data-days]")).toHaveText(/^\d+ \w{3} to \d+ \w{3} 20\d\d, UTC days to \d+ \w{3}, US Pacific from \d+ \w{3}$/);
  await expect(about).toContainText("a Mac that changes network on a day can count twice");
  await page.keyboard.press("Escape");
  await expect(about).toHaveCount(0);
  // How we count: every definition and rule in one dialog over the page.
  await page.getByRole("button", { name: "How we count" }).click();
  const how = page.getByRole("dialog", { name: "How we count" });
  await expect(how).toContainText("A percentage only from a base of 20.");
  await expect(how).toContainText("Any count from 1 to 4 shows as <5.");
  await expect(how).toContainText("installs cannot be split by source");
  await expect(how.locator("[data-counter-days]")).toContainText(/The update server's days before \d+ \w{3} 20\d\d are UTC days/);
  await how.getByRole("button", { name: "Close" }).click();
  await expect(how).toHaveCount(0);
  // The chart's tooltip names each day's hours: the first day of the range is a UTC day, the last a US Pacific day.
  const chart = page.locator("#main-chart");
  const plot = chart.locator(".recharts-wrapper").first();
  await plot.scrollIntoViewIfNeeded();
  const box = (await plot.boundingBox())!;
  const tooltip = chart.locator(".recharts-tooltip-wrapper");
  await page.mouse.move(box.x + 60, box.y + box.height / 2);
  await page.mouse.move(box.x + 52, box.y + box.height / 2);
  await expect(tooltip).toContainText(/\d+ \w{3} 20\d\d · UTC/);
  await page.mouse.move(box.x + box.width - 20, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width - 12, box.y + box.height / 2);
  await expect(tooltip).toContainText(/\d+ \w{3} 20\d\d · US Pacific/);
  await expect(chart.getByRole("list", { name: "Annotations on this chart" })).toContainText("Product Hunt launch");
  // Its table has every day's total and its versions, newest first, each day's hours named across the switch.
  await chart.getByRole("button", { name: "Show the data" }).click();
  const installsData = page.getByRole("dialog", { name: "Active installs per day" });
  await expect(installsData.locator("table thead")).toContainText(/Active installs.*alpha 14.*alpha 13.*alpha 12/);
  await expect(installsData.locator("table")).toContainText("(UTC)");
  await expect(installsData.locator("table")).toContainText("(US Pacific)");
  await page.keyboard.press("Escape");
  // Choosing another number redraws the chart with it; update downloads have their versions in the table.
  await page.locator('[data-kpi="updates"]').getByRole("button", { name: /^Updates/ }).click();
  await expect(chart).toHaveAttribute("data-chart", "updates");
  // Days of 1 to 4 are drawn as a soft band up to 5, never left out of the chart.
  await expect(chart.locator('[data-legend="under"]')).toHaveText("Under 5");
  await expect(installs.getByRole("button", { name: /^Active installs/ })).toHaveAttribute("aria-pressed", "false");
  await chart.getByRole("button", { name: "Show the data" }).click();
  await expect(page.getByRole("dialog", { name: "Updates per day" }).locator("table thead")).toContainText(/Update downloads.*alpha 14/);
  await page.keyboard.press("Escape");
  await page.locator('[data-kpi="pageviews"]').getByRole("button", { name: /^Page views/ }).click();
  await expect(chart.getByRole("heading", { name: "Page views per day" })).toBeVisible();
  await expect(chart.getByText("Previous period", { exact: true })).toBeVisible();
  // A number opens its own page with the period before dashed over it.
  await chart.getByRole("link", { name: "Open Page views" }).click();
  await expect(page).toHaveURL(/\/metrics\/pageviews$/);
  await expect(page.getByRole("heading", { name: "Page views", level: 1 })).toBeVisible();
  await expect(page.getByText("Previous period", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: /^Page views per day\./ })).toBeVisible();
  await shot(page, "metric");
  await page.getByRole("link", { name: "Dashboard" }).first().click();
  await expect(page).toHaveURL(/\/$/);
});

test("INSIGHTS-002 the dashboard's panels: the funnel and breakdown lists, their limits in info, every per-day breakdown a table away", async ({ page }) => {
  await signIn(page);
  await expect(page.locator("[data-kpi]").first()).toBeVisible();
  // The funnel: three steps, the biggest drop marked, active installs apart as the installed base.
  await expect(page.locator("[data-step]")).toHaveCount(4);
  expect(await page.locator('[data-block="funnel"] ol [data-step]').count()).toBe(3);
  await expect(page.locator('[data-step="downloadClicks"]')).toContainText("per 100 page views");
  await expect(page.locator('[data-step="downloadClicks"] [data-leak]')).toContainText("the biggest drop");
  await expect(page.locator('[data-step="installs"]')).toContainText("installed base");
  // Clicks to files: a rate over the counter's US Pacific days only, naming them; files partly UTC, so no bar against page views.
  await expect(page.locator('[data-step="filesDelivered"]')).toContainText(/[\d.]+ per 100 clicks · \d+ \w{3} to \d+ \w{3}/);
  await expect(page.locator('[data-step="filesDelivered"]')).not.toContainText("No rate: different day boundaries");
  await expect(page.locator('[data-step="filesDelivered"] [data-not-to-scale]')).toHaveText("Not to scale");
  // Every panel's days and limits are in its info.
  for (const [block, title] of [["funnel", "From visit to install"], ["sources", "Sources"], ["campaigns", "Campaigns and links"], ["posts", "Posts"], ["annotations", "Annotations"], ["versions", "Versions"], ["update-speed", "Update speed"]] as const) {
    await page.locator(`[data-block="${block}"]`).getByRole("button", { name: `About ${title}` }).click();
    await expect(page.getByRole("dialog", { name: `About ${title}` }).locator("[data-limits]")).toContainText("Limits.");
    await page.keyboard.press("Escape");
  }
  await page.locator('[data-block="funnel"]').getByRole("button", { name: "About From visit to install" }).click();
  await expect(page.getByRole("dialog", { name: "About From visit to install" })).toContainText("A rate is shown only from a base of 20");
  await page.keyboard.press("Escape");
  // Breakdowns as lists: sources ranked with their clicks, versions newest first, update speed per release.
  await expect(page.locator('[data-block="sources"] [data-source="direct"]')).toContainText(/\d/);
  // Today's fixture periods start before sources were recorded: no change per source.
  await expect(page.locator('[data-block="sources"]')).not.toContainText("Change");
  expect((await page.locator('[data-block="versions"] [data-version]').evaluateAll((nodes) => nodes.map((node) => node.textContent))).slice(0, 3).map((text) => text?.replace(/[\d,.%<]+/g, ""))).toEqual(["alpha ", "alpha ", "alpha "]);
  expect(await page.locator('[data-block="versions"] [data-version]').evaluateAll((nodes) => nodes.slice(0, 3).map((node) => node.getAttribute("data-version")))).toEqual(["0.1.0-alpha.14", "0.1.0-alpha.13", "0.1.0-alpha.12"]);
  await expect(page.locator('[data-block="update-speed"] [data-release="0.1.0-alpha.14"]')).toContainText("days");
  await shot(page, "dashboard");

  // Every per-day breakdown is a table away, and the same table as a file, with what the page shows ("<5" stays "<5").
  await page.locator('[data-block="sources"]').getByRole("button", { name: "Show the data" }).click();
  const sourcesData = page.getByRole("dialog", { name: "Downloads by source per day" });
  await expect(sourcesData.locator("table")).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), sourcesData.getByRole("button", { name: "Download as CSV" }).click()]);
  expect(file.suggestedFilename()).toBe("downloads-by-source-per-day.csv");
  const csv = await (await file.createReadStream()).toArray().then((chunks) => Buffer.concat(chunks).toString("utf8"));
  expect(csv.split("\r\n")[0]).toBe("Day,Source unknown,Product Hunt,Search,Direct,Articles,Other sources,Hidden together");
  expect(csv).not.toMatch(/,[1-4](,|\r)/);
  await page.keyboard.press("Escape");
  // Each panel has an address.
  await expect(page.locator("section#sources")).toHaveCount(1);
  // The annotations say what happened around them.
  await expect(page.locator('[data-block="annotations"] [data-impact]').first()).toContainText(/^[\d,<]+ vs [\d,<]+ clicks, \d+ days? each side/);

});

test("INSIGHTS-003 the date range and the comparison apply to every block and stay in the address", async ({ page }) => {
  await signIn(page);
  const value = page.locator('[data-kpi="pageviews"] [data-value]');
  const month = await value.textContent();
  await page.getByRole("radio", { name: "Last 7 days" }).click();
  await expect(page).toHaveURL(/\?range=7d$/);
  await expect(value).not.toHaveText(month!);
  await page.getByLabel("Compare to previous period").uncheck();
  await expect(page).toHaveURL(/range=7d&compare=off/);
  await page.locator("#main-chart").getByRole("link", { name: "Open Active installs" }).click();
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
  for (const id of ["installs", "filesDelivered", "updates"]) await expect(page.locator(`[data-kpi="${id}"]`)).toContainText("No data yet");
  for (const block of ["versions", "update-speed"]) await expect(page.locator(`[data-block="${block}"]`)).toContainText(message);
  await expect(page.locator('[data-source="counter"]')).toContainText(message);
  // The website's numbers still show, and fill the chart.
  await expect(page.locator('[data-kpi="pageviews"] [data-value]')).toHaveText(/^[\d,]+$/);
  await expect(page.locator("#main-chart")).toHaveAttribute("data-chart", "pageviews");
  // No counter answered, so no UTC days are claimed: its numbers name the reporting days, and why there is none.
  await page.getByRole("button", { name: "About Active installs" }).click();
  const about = page.getByRole("dialog", { name: "About Active installs" });
  await expect(about.locator("[data-days]")).toHaveText("US Pacific days");
  await expect(about).toContainText(message);
  await page.keyboard.press("Escape");
  await shot(page, "no-data-yet");
});

test("INSIGHTS-008 a period that starts before counting began shows its counted days, labelled, without a comparison", async ({ page, baseURL }) => {
  // The fresh install (tests/fixtures.ts, freshStart): the website counted from 27 days before yesterday, the counter only yesterday.
  const fresh = baseURL!.replace(/:(\d+)$/, (_match, port: string) => `:${Number(port) + 2}`);
  await page.goto(`${fresh}/__e2e/sign-in`);
  const reason = "No comparison: the previous period was before counting started.";
  await expect(page.getByRole("radio", { name: "Last 30 days" })).toHaveAttribute("data-state", "on");
  for (const id of ["pageviews", "downloadClicks", "filesDelivered", "installs", "updates"]) {
    const stat = page.locator(`[data-kpi="${id}"]`);
    // A number (or <5), never the dash, without a change, with a short note of its days; its info says exactly which and why it is not compared.
    await expect(stat.locator("[data-value]")).toHaveText(/^([\d,]+|<5)$/);
    await expect(stat.locator('[class*="trend-badge"]')).toHaveCount(0);
    await expect(stat.locator("[data-clamp]")).toHaveText(id === "pageviews" || id === "downloadClicks" ? /^(\d+|\d+ \w{3}) to \d+ \w{3}$/ : /^Only \d+ \w{3}$/);
    await stat.getByRole("button", { name: /^About / }).click();
    const about = page.getByRole("dialog", { name: /^About / });
    await expect(about.locator("[data-no-comparison-reason]")).toHaveText(reason);
    await expect(about.locator("[data-days]")).toHaveText(id === "pageviews" || id === "downloadClicks"
      ? /^\d+ \w{3} to \d+ \w{3} 20\d\d, US Pacific days; counting started \d+ \w{3}$/
      : /^\d+ \w{3} 20\d\d, UTC days; counting started \d+ \w{3}$/);
    await page.keyboard.press("Escape");
    await expect(about).toHaveCount(0);
  }
  // The counter counted only yesterday, a UTC day, and the number says so.
  await expect(page.locator('[data-kpi="installs"] [data-latest-day]')).toHaveText(/^\d+ \w{3} \(UTC\) · avg ([\d,]+|<5)$/);
  // The funnel has its numbers; files are counted on other days than page views, so their bar is not drawn to scale.
  await expect(page.locator('[data-block="funnel"]')).not.toContainText("No numbers for these days yet.");
  await expect(page.locator('[data-step="filesDelivered"] [data-not-to-scale]')).toBeVisible();
  await expect(page.locator('[data-step="filesDelivered"]')).toContainText("No rate: different day boundaries (US Pacific and UTC)");
  await expect(page.locator('[data-step="filesDelivered"] [data-clamp]')).toHaveText(/^Only \d+ \w{3}$/);
  await page.locator('[data-block="sources"]').getByRole("button", { name: "About Sources" }).click();
  await expect(page.getByRole("dialog", { name: "About Sources" })).toContainText(reason);
  await page.keyboard.press("Escape");
  await shot(page, "fresh-install");
  // The metric page: the whole period on the axis, the counted days in words.
  await page.locator('[data-kpi="pageviews"]').getByRole("button", { name: /^Page views/ }).click();
  await page.locator("#main-chart").getByRole("link", { name: "Open Page views" }).click();
  await page.locator('[data-block="metric"]').getByRole("button", { name: "About Per day" }).click();
  await expect(page.getByRole("dialog", { name: "About Per day" }).locator("[data-days]")).toContainText("counting started");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-no-comparison]")).toHaveText(reason);
  // Not compared, so no period before is drawn either.
  await expect(page.getByText("Previous period", { exact: true })).toHaveCount(0);
});

test("INSIGHTS-010 the update counter's first two days, one under 5 and one hidden, still read and show", async ({ page, baseURL }) => {
  // tests/fixtures.ts, sparseStart: a made-up 3 Macs the first day and 23 the second, in the shape production showed on 20 December 2026.
  const sparse = baseURL!.replace(/:(\d+)$/, (_match, port: string) => `:${Number(port) + 3}`);
  await page.goto(`${sparse}/__e2e/sign-in`);
  // The latest day is hidden, so the number is the average, said so, over the two days counted.
  const installs = page.locator('[data-kpi="installs"]');
  await expect(installs.locator("[data-value]")).toHaveText("13");
  await expect(installs.locator("[data-unit]")).toHaveText("avg per day");
  await expect(installs.locator("[data-latest-day]")).toHaveCount(0);
  await expect(installs.locator("[data-clamp]")).toHaveText(/^(\d+|\d+ \w{3}) to \d+ \w{3}$/);
  await installs.getByRole("button", { name: "About Active installs" }).click();
  await expect(page.getByRole("dialog", { name: "About Active installs" }).locator("[data-latest-reason]")).toContainText("is hidden, so that a count under 5");
  await page.keyboard.press("Escape");
  // Two days are no chart: they are shown as numbers, never as an empty axis.
  const chart = page.locator("#main-chart");
  await expect(chart).toHaveAttribute("data-chart", "installs");
  const days = chart.locator("[data-sparse] [data-day]");
  await expect(days).toHaveCount(2);
  await expect(days.nth(0)).toContainText(/\(UTC\)Under 5$/);
  await expect(days.nth(1)).toContainText(/\(UTC\)Hidden$/);
  await expect(chart.locator(".recharts-wrapper")).toHaveCount(0);
  // The numbers are still a table away, as the server sent them.
  await chart.getByRole("button", { name: "Show the data" }).click();
  const data = page.getByRole("dialog", { name: "Active installs per day" });
  await expect(data.locator("table")).toContainText("<5");
  await expect(data.locator("table")).toContainText("hidden");
  await page.keyboard.press("Escape");
  await shot(page, "two-install-days");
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
  await expect(page.locator("#main-chart").getByRole("list", { name: "Annotations on this chart" })).toContainText(title);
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
      await expect(page.locator("[data-period]")).toContainText("10 Dec to 16 Dec 2026 · US Pacific days");
      const chart = page.locator('[data-block="metric"]');
      await expect(chart.getByRole("list", { name: "Annotations on this chart" })).toContainText(`13 Dec: ${title}`);
      const tick = chart.locator(".recharts-cartesian-axis-tick text").filter({ hasText: /^13 Dec$/ });
      await expect(tick).toHaveCount(1);
      const markers = chart.locator(".recharts-reference-line-line");
      const tickX = Number(await tick.getAttribute("x"));
      const markerXs = await markers.evaluateAll((lines) => lines.map((line) => Number(line.getAttribute("x1"))));
      expect(markerXs.some((x) => Math.abs(x - tickX) < 1)).toBe(true);
      await chart.getByRole("button", { name: "Show the data" }).click();
      await expect(page.getByRole("dialog", { name: "Page views per day" }).getByRole("rowheader", { name: "13 Dec 2026" })).toBeVisible();
      await page.keyboard.press("Escape");

      await page.goto("/");
      await block.getByRole("button", { name: `Delete "${title}"` }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
      await expect(block.getByRole("list", { name: "Annotations" })).not.toContainText(title);
    });
  });
}

test("INSIGHTS-011 the account menu sits at the foot of the sidebar: the GitHub login, the appearance and Sign out", async ({ page, isMobile }) => {
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  // Not in the header: on a phone it is at the foot of the menu that slides over the page.
  await expect(page.locator("main").getByRole("button", { name: /^Account/ })).toHaveCount(0);
  if (isMobile) await page.getByRole("button", { name: "Open the menu" }).click();
  const frame = isMobile ? page.getByRole("dialog") : page.locator("aside");
  await frame.getByRole("button", { name: /^Account/ }).click();
  await expect(page.getByText("Signed in with GitHub")).toBeVisible();
  await shot(page, "account-menu");
  await page.getByRole("button", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: "Sign in with GitHub" })).toBeVisible();
});
