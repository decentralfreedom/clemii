// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { expect, test, type Page } from "@playwright/test";
import { readAllReleaseNotes } from "@clemii/release-notes/files";
import { releases } from "../shared/releases";

/** Every picture on the page has loaded at its full 1200x630 and was sized before it did. */
async function expectPicturesLoaded(page: Page, selector: string) {
  const pictures = page.locator(selector);
  for (const picture of await pictures.all()) {
    await picture.scrollIntoViewIfNeeded();
    await expect(picture).toHaveAttribute("width", "1200");
    await expect(picture).toHaveAttribute("height", "630");
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBe(1200);
  }
}

test("RELEASES-001 lists every published release with its picture, newest first", async ({ page }, testInfo) => {
  await page.goto("/releases");
  await expect(page.getByRole("heading", { level: 1, name: "Release notes." })).toBeVisible();
  // The header carries only the site's own navigation: no link floats beneath it.
  await expect(page.locator(".site-header").getByRole("link", { name: /All releases/ })).toHaveCount(0);
  const articles = page.locator("main ol > li");
  const [newest] = releases;
  await expect(articles).toHaveCount(releases.length);
  await expect(articles.first().getByRole("heading", { level: 2 })).toHaveText(newest!.title);
  await expect(articles.first()).toContainText(newest!.displayVersion);
  await expect(articles.first()).toContainText(newest!.displayDate);
  await expect(articles.last().getByRole("heading", { level: 2 })).toHaveText("Our first notarized alpha.");
  // Only the first picture loads at once; the rest wait until they are near.
  await expect(articles.first().locator("img")).toHaveAttribute("loading", "eager");
  await expect(articles.nth(1).locator("img")).toHaveAttribute("loading", "lazy");
  await expect(page.getByRole("heading", { level: 3, name: "New" }).first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("releases-top.png") });
  await expectPicturesLoaded(page, "main ol img");
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath("releases.png"), fullPage: true, scale: "css" });

  await articles.first().getByRole("link", { name: newest!.title }).click();
  await expect(page).toHaveURL(new URL(`/releases/${newest!.slug}`, page.url()).href);
});

test("RELEASES-004 keeps a release off the website until its download is verified", async ({ request }) => {
  // published: false in macos/release-notes, until the immutable download is published and verified.
  const unpublished = readAllReleaseNotes().filter((release) => !release.published);
  for (const release of unpublished) {
    expect(releases.map((listed) => listed.slug)).not.toContain(release.slug);
    const response = await request.get(`/releases/${release.slug}`);
    expect(response.status()).toBe(404);
  }
});

test("RELEASES-002 shows one release with its picture, changes and notes", async ({ page }, testInfo) => {
  await page.goto("/releases/0.1.0-alpha.7");
  await expect(page.getByRole("heading", { level: 1, name: "Your words, written your way." })).toBeVisible();
  for (const section of ["New", "Improved", "Fixed", "Good to know"]) {
    await expect(page.getByRole("heading", { level: 2, name: section })).toBeVisible();
  }
  await expect(page.getByText("Vocabulary you teach by voice.")).toBeVisible();
  await expect(page.getByText(/Build 16 · Apple silicon and macOS 15 or later/)).toBeVisible();
  await expectPicturesLoaded(page, "main img");
  // Shared links show the same picture.
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", /\/media\/releases\/clemii-listening\.jpg$/);
  await expect(page.locator('meta[property="og:image:type"]')).toHaveAttribute("content", "image/jpeg");
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.screenshot({ path: testInfo.outputPath("release.png"), fullPage: true, scale: "css" });

  await page.getByRole("link", { name: "All releases" }).click();
  await expect(page).toHaveURL(/\/releases$/);
});

test("RELEASES-003 serves the release pictures for the website and link previews", async ({ request }) => {
  for (const [path, type] of [["/media/releases/duo.webp", "image/webp"], ["/media/releases/duo.jpg", "image/jpeg"]] as const) {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe(type);
  }
});
