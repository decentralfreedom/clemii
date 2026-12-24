import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.CLEMII_E2E_BASE_URL ?? "http://127.0.0.1:4173";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL)) {
  throw new Error("CLEMII_E2E_BASE_URL must be an HTTP 127.0.0.1 URL with a port");
}
const port = new URL(baseURL).port;

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  // Shared CI runners must not contend over software-rendered WebGL contexts.
  // https://playwright.dev/docs/ci#workers
  workers: process.env.CI ? 1 : undefined,
  forbidOnly: Boolean(process.env.CI),
  globalTimeout: process.env.CI ? 15 * 60 * 1000 : undefined,
  // One retry on CI (https://playwright.dev/docs/test-retries): a test that passes on
  // its retry is reported as flaky, not hidden. The GitHub reporter annotates each
  // flaky test with its first failure and lists them in the run summary, and the
  // failed attempt's trace is uploaded with the job's artifacts.
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["line"]] : "line",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mobile",
      use: { ...devices["iPhone 13"], browserName: "chromium" },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
    },
  ],
  webServer: [
    {
      command: `NODE_ENV=test PORT=${port} CLEMII_PUBLIC_BASE_URL=${baseURL} bun server/index.ts`,
      url: `${baseURL}/health/ready`,
      reuseExistingServer: false,
    },
    // The audio-to-text tool's model, from a second origin like models.clemii.com, when
    // CLEMII_MODEL_PARTS_DIR holds its parts (tests/audio-to-text.spec.ts explains the setup).
    ...(process.env.CLEMII_MODEL_PARTS_DIR ? [{
      command: `CLEMII_SITE_ORIGIN=${baseURL} CLEMII_MODEL_PARTS_PORT=${new URL(process.env.CLEMII_MODEL_ORIGIN ?? "http://127.0.0.1:4174").port} bun scripts/models/serve-model-parts.ts`,
      url: `${process.env.CLEMII_MODEL_ORIGIN ?? "http://127.0.0.1:4174"}/health`,
      reuseExistingServer: false,
    }] : []),
  ],
});
