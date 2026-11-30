// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Photographs the brothers for the community (Discord): opens scripts/mascot/community.html in the
// development server and saves each pose as a 1024-pixel PNG on a clear background. Run again after
// changing the figures:  bun scripts/generate-community-art.ts [out dir]
//   <out>/clemii-<pose>.png, <out>/big-<pose>.png   waving, cheering, thinking, pointing, listening, sad, presenting, hello
//   <out>/duo.png                                   both, waving
import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

const out = process.argv[2] ?? "community-art";
const port = 4699;
const server = Bun.spawn(["bunx", "vite", "--port", String(port), "--strictPort"], { stdout: "ignore", stderr: "inherit" });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (let attempt = 0; ; attempt++) {
    try { await page.goto(`http://localhost:${port}/scripts/mascot/community.html`); break; }
    catch (error) { if (attempt > 40) throw error; await Bun.sleep(250); }
  }
  // Vite may reload the page once while it optimises dependencies; wait until the page is settled.
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(() => Array.isArray(window.pictures));
  await Bun.sleep(500);
  await page.waitForFunction(() => Array.isArray(window.pictures));
  await mkdir(out, { recursive: true });
  for (const name of await page.evaluate(() => window.pictures)) {
    const png = Buffer.from((await page.evaluate((pose) => window.picture(pose), name)).split(",")[1]!, "base64");
    await writeFile(`${out}/${name}.png`, png);
  }
  console.info(`Wrote the brothers to ${out}`);
} finally {
  await browser.close();
  server.kill();
}
