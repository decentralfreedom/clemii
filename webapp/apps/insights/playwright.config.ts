// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Browser journeys of Insights (docs/user-journeys/insights.md), against the
// real app serving the built page (bun run build first, or bun run test:e2e)
// with the fake CMS and counter of tests/fixtures.ts.
import { defineConfig, devices } from "@playwright/test";

// Another port (INSIGHTS_E2E_PORT) lets two checkouts run their journeys at once; the instance without the counter is the next port, the fresh install the one after, two install days the next.
const port = Number(process.env.INSIGHTS_E2E_PORT ?? 4320);

export default defineConfig({
  testDir: "./tests",
  testMatch: "*.e2e.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // One retry in CI; a journey that needs it is reported as flaky, never as passed.
  retries: process.env.CI ? 1 : 0,
  reporter: "line",
  use: { baseURL: `https://localhost:${port}`, ignoreHTTPSErrors: true, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["iPhone 13"], browserName: "chromium" } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: {
    command: `PORT=${port} bun tests/e2e-server.ts`,
    url: `https://localhost:${port}/health/live`,
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
  },
});
