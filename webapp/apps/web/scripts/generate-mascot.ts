// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Photographs the mascot: opens scripts/mascot/portraits.html in the development server, which poses
// the hero's own clemii figure, and saves each pose as a picture; and scripts/mascot/community.html
// for the two brothers together. The outputs are committed; run again after changing the figures:
//   bun scripts/generate-mascot.ts [picture ...]      (all of them when none is named)
//   src/media/mascot/clemii-<pose>.webp        listening, sad, peeking, grip
//   src/media/mascot/clemii-<pose>-soft.webp   peeking and grip, toned down to sit in the marble collage
//   src/media/mascot/clemii-avatar.webp        his profile picture: head and shoulders on the logo's globe
//   src/media/mascot/brothers[-small].webp     clemii and his big brother, waving (the about page)
//   src/media/mascot/brothers-question[-small].webp  the big one examining clemii, who listens (Verified Messages)
//   src/media/mascot/big-avatar.webp           the big brother's profile picture, on the same globe
import { chromium, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import sharp from "sharp";

const wanted = new Set(process.argv.slice(2));
const want = (name: string) => wanted.size === 0 || wanted.has(name);
const out = "src/media/mascot";

// The logo's globe (public/clemii-mark.svg): its violet to blue gradient and the shade at its foot.
// The avatar is a square; pages cut it to a circle.
const globe = (size: number) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1 1">
<defs><linearGradient id="g" x1=".15" y1=".1" x2=".85" y2=".9"><stop offset="0" stop-color="#b874ff"/><stop offset=".45" stop-color="#6a4afd"/><stop offset="1" stop-color="#1f3bdc"/></linearGradient>
<radialGradient id="s" cx=".7" cy=".76" r=".75"><stop offset="0" stop-color="#1a1a9c" stop-opacity=".55"/><stop offset="1" stop-color="#1a1a9c" stop-opacity="0"/></radialGradient>
<radialGradient id="l" cx=".3" cy=".22" r=".5"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
<rect width="1" height="1" fill="url(#g)"/><rect width="1" height="1" fill="url(#s)"/><rect width="1" height="1" fill="url(#l)"/></svg>`);

async function open(page: Page, url: string, ready: string) {
  for (let attempt = 0; ; attempt++) {
    try { await page.goto(url); break; }
    catch (error) { if (attempt > 40) throw error; await Bun.sleep(250); }
  }
  // Vite may reload the page once while it optimises dependencies; wait until the page is settled.
  await page.waitForLoadState("networkidle");
  await page.waitForFunction((name) => Array.isArray((window as unknown as Record<string, unknown>)[name]), ready);
}
const png = (data: string) => Buffer.from(data.split(",")[1]!, "base64");

const port = 4698;
const server = Bun.spawn(["bunx", "vite", "--port", String(port), "--strictPort"], { stdout: "ignore", stderr: "inherit" });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await mkdir(out, { recursive: true });
  await open(page, `http://localhost:${port}/scripts/mascot/portraits.html`, "portraits");
  for (const name of await page.evaluate(() => window.portraits)) {
    if (!want(name)) continue;
    const picture = png(await page.evaluate((pose) => window.portrait(pose), name));
    if (name === "avatar") {
      // 256 pixels: sharp at three times the largest avatar on the site (44px).
      const figure = await sharp(picture).resize(256, 256).png().toBuffer();
      await sharp(globe(256)).composite([{ input: figure }]).webp({ quality: 88 }).toFile(`${out}/clemii-avatar.webp`);
      continue;
    }
    await sharp(picture).webp({ quality: 90, alphaQuality: 100 }).toFile(`${out}/clemii-${name}.webp`);
    if (name === "peeking" || name === "grip") await sharp(picture).modulate({ saturation: 0.7 }).webp({ quality: 90, alphaQuality: 100 }).toFile(`${out}/clemii-${name}-soft.webp`);
  }
  if (want("brothers") || want("question")) await open(page, `http://localhost:${port}/scripts/mascot/community.html`, "pictures");
  if (want("brothers")) {
    const duo = png(await page.evaluate(() => window.picture("duo")));
    // 1600 by 1032, trimmed to the brothers themselves.
    const trimmed = await sharp(duo).trim({ threshold: 1 }).png().toBuffer();
    for (const [suffix, width] of [["", 960], ["-small", 560]] as const) {
      await sharp(trimmed).resize({ width }).webp({ quality: 86, alphaQuality: 90 }).toFile(`${out}/brothers${suffix}.webp`);
    }
    // The big brother's profile picture, framed as clemii's: head and crest in the circle, shoulders at its foot.
    const big = png(await page.evaluate(() => window.picture("big-hello")));
    const face = await sharp(big).extract({ left: 216, top: 44, width: 590, height: 590 }).resize(256, 256).png().toBuffer();
    await sharp(globe(256)).composite([{ input: face }]).webp({ quality: 88 }).toFile(`${out}/big-avatar.webp`);
  }
  if (want("question")) {
    // The Verified Messages opening: the big one examining clemii, who listens; trimmed to the brothers.
    const question = await sharp(png(await page.evaluate(() => window.picture("question")))).trim({ threshold: 1 }).png().toBuffer();
    for (const [suffix, width] of [["", 960], ["-small", 560]] as const) {
      await sharp(question).resize({ width }).webp({ quality: 86, alphaQuality: 90 }).toFile(`${out}/brothers-question${suffix}.webp`);
    }
  }
  console.info(`Wrote the mascot's pictures to ${out}`);
} finally {
  await browser.close();
  server.kill();
}
