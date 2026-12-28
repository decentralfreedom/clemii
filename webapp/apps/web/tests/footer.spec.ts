// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { expect, test } from "@playwright/test";

/** Phone: Product beside Free tools over Legal. Tablet: the brand above three columns. Desktop: one row. */
test("LANDING-FOOTER-001 groups the links in left-aligned columns at every width, in both languages", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [path, names] of [["/", ["Product", "Free tools", "Legal"]], ["/de", ["Produkt", "Kostenlose Tools", "Rechtliches"]]] as const) {
    for (const width of [320, 390, 640, 768, 1024, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(path);
      const footer = page.getByRole("contentinfo");
      await footer.scrollIntoViewIfNeeded();
      const groups = names.map((name) => footer.getByRole("navigation", { name, exact: true }));
      const [product, tools, legal] = await Promise.all(groups.map(async (group) => (await group.boundingBox())!));
      await footer.screenshot({ path: testInfo.outputPath(`footer${path.replace("/", "-")}-${width}.png`) });
      expect(Math.abs(product!.y - tools!.y)).toBeLessThan(1);
      expect(product!.x + product!.width).toBeLessThan(tools!.x);
      if (width < 640) {
        expect(legal!.x).toBeCloseTo(tools!.x, 0);
        expect(legal!.y - (tools!.y + tools!.height)).toBeCloseTo(40, 0);
      } else {
        expect(Math.abs(legal!.y - tools!.y)).toBeLessThan(1);
        expect(tools!.x + tools!.width).toBeLessThan(legal!.x);
      }
      const brand = (await footer.getByRole("link", { name: /clemii/ }).first().boundingBox())!;
      if (width < 1024) expect(brand.y + brand.height).toBeLessThan(product!.y);
      else expect(brand.x).toBeLessThan(product!.x);
      for (const group of groups) {
        const box = (await group.boundingBox())!;
        for (const link of await group.getByRole("link").all()) {
          const linkBox = (await link.boundingBox())!;
          expect(linkBox.x).toBeCloseTo(box.x, 0);
          // One line each, except German's longest labels on the narrowest phone.
          if (width > 320) expect(linkBox.height).toBeLessThan(30);
        }
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    }
  }
});

test("SEARCH-007 the footer and the home page link to the free tools in the page's language, without JavaScript", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const page = await context.newPage();
  for (const [path, tools, names] of [
    ["/", ["/mic-test", "/audio-to-text"], ["Microphone test", "Audio to text"]],
    ["/de", ["/de/mikrofon-test", "/de/audio-transkribieren"], ["Mikrofon-Test", "Audio transkribieren"]],
  ] as const) {
    await page.goto(path);
    const group = page.getByRole("contentinfo").getByRole("navigation", { name: path === "/" ? "Free tools" : "Kostenlose Tools" });
    const line = page.locator("main .final-tools");
    await expect(line).toBeVisible();
    await expect(line.getByRole("link")).toHaveCount(2);
    for (const [index, href] of tools.entries()) {
      await expect(group.getByRole("link", { name: names[index]!, exact: true })).toHaveAttribute("href", href);
      await expect(line.locator(`a[href="${href}"]`)).toBeVisible();
    }
  }
  // Every page carries the footer, so the tools are one click from the blog as well.
  for (const href of ["/mic-test", "/de/audio-transkribieren"]) {
    await page.goto(href);
    await expect(page.getByRole("contentinfo").locator(`nav a[href="${href}"]:not([hreflang])`)).toBeVisible();
  }
  await context.close();
});
