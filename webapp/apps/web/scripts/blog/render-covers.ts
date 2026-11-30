// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Renders 1200x630 social previews (PNG) and 800px card images (WebP) from cover-template.html, or converts
// an article's title image to both. Covers are committed; this only runs for covers whose files are missing.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import sharp from "sharp";
import { chromium, type Page } from "@playwright/test";
import { type BlogCoverPlan } from "@clemii/article";
import { coverTemplatePath } from "./build-blog";

const escapeHTML = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** A fresh page in a fresh browser can be asked for a screenshot before Chromium has drawn its first
 * frame; CI then fails with "Unable to capture screenshot". Wait for two drawn frames, and try again
 * only on that error. */
async function screenshot(page: Page) {
  for (let attempt = 1; ; attempt++) {
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    try {
      return await page.screenshot({ type: "png" });
    } catch (error) {
      if (attempt >= 3 || !String(error).includes("Unable to capture screenshot")) throw error;
    }
  }
}

export async function renderCovers(all: BlogCoverPlan[], publicDir = "public") {
  // An article's title image is its cover: converted, not drawn.
  for (const cover of all.filter((cover) => cover.source)) {
    const png = await sharp(cover.source).resize(1200, 630, { fit: "cover" }).png({ compressionLevel: 9 }).toBuffer();
    await mkdir(dirname(`${publicDir}${cover.path}`), { recursive: true });
    await writeFile(`${publicDir}${cover.path}`, png);
    await writeFile(`${publicDir}${cover.cardPath}`, await sharp(png).resize({ width: 800 }).webp({ quality: 84 }).toBuffer());
  }
  const covers = all.filter((cover) => !cover.source);
  if (!covers.length) return;
  const template = await readFile(coverTemplatePath, "utf8");
  const browser = await chromium.launch();
  try {
    for (const cover of covers) {
      const values: Record<string, string> = {
        LANG: cover.lang, TITLE: cover.title,
        LISTENING: cover.lang === "de" ? "Hört zu" : "Listening",
      };
      const html = template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
        if (!(key in values)) throw new Error(`Unknown cover placeholder: ${key}`);
        return escapeHTML(values[key]!);
      });
      const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
      try {
        // The composition is self-contained and must not load remote resources.
        await page.route("**/*", (route) => route.abort());
        await page.setContent(html);
        await page.waitForSelector("body[data-ready]");
        await page.evaluate(() => document.fonts.ready);
        if (await page.locator("h1").textContent() !== cover.title) throw new Error("Cover title did not render correctly");
        const png = await screenshot(page);
        await mkdir(dirname(`${publicDir}${cover.path}`), { recursive: true });
        await writeFile(`${publicDir}${cover.path}`, await sharp(png).png({ compressionLevel: 9 }).toBuffer());
        await writeFile(`${publicDir}${cover.cardPath}`, await sharp(png).resize({ width: 800 }).webp({ quality: 84 }).toBuffer());
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
}
