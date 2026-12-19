// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Screenshots for a pull request, not a journey: every page at 1440, 1280 and 390
// pixels, light and dark, with the fixture data. Runs only with
// INSIGHTS_SCREENSHOTS=<folder> (bunx playwright test screenshots --project=desktop).
import { test } from "@playwright/test";

const folder = process.env.INSIGHTS_SCREENSHOTS;
const pages = { dashboard: "/", "dashboard-7-days": "/?range=7d", metric: "/metrics/downloadClicks", installs: "/metrics/installs", updates: "/metrics/updates", links: "/links" };

for (const scheme of ["light", "dark"] as const) {
  for (const width of [1440, 1280, 390]) {
    test(`screenshots at ${width}px, ${scheme}`, async ({ browser }, info) => {
      test.skip(!folder || info.project.name !== "desktop", "Set INSIGHTS_SCREENSHOTS to take them");
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, ignoreHTTPSErrors: true, deviceScaleFactor: 2, baseURL: info.project.use.baseURL });
      const page = await context.newPage();
      await page.goto("/__e2e/sign-in");
      for (const [name, path] of Object.entries(pages)) {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        await page.screenshot({ path: `${folder}/${name}-${width}-${scheme}.png`, fullPage: true });
      }
      await context.close();
    });
  }
}
