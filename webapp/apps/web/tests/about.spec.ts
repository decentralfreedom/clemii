// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { expect, test } from "@playwright/test";

const pages = [
  { language: "en", path: "/about", home: "/", title: "Made for your voice. Built in the open.", about: "About clemii", counterpart: "/de/ueber-clemii", privacy: "/datenschutz", maker: "Who builds clemii", vision: "By 2035, you leave the laptop behind. You talk, your devices listen, privately, wherever life takes you.", photo: "Clemens at a turquoise waterfall in the jungle, smiling." },
  { language: "de", path: "/de/ueber-clemii", home: "/de", title: "Für deine Stimme gemacht. Offen entwickelt.", about: "Über clemii", counterpart: "/about", privacy: "/de/datenschutz", maker: "Wer clemii entwickelt", vision: "2035 lässt du den Laptop zu Hause. Du sprichst, deine Geräte hören zu, privat und wohin das Leben dich führt.", photo: "Clemens lächelnd an einem türkisen Wasserfall im Dschungel." },
] as const;

for (const about of pages) {
  test(`ABOUT-001 the footer leads to the ${about.language} about page, which says what clemii is and how to join in`, async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(about.home);
    await page.getByRole("contentinfo").getByRole("link", { name: about.about, exact: true }).click();
    await expect(page).toHaveURL(about.path);
    await expect(page.locator("html")).toHaveAttribute("lang", about.language);
    expect((await page.getByRole("heading", { level: 1 }).innerText()).replace(/\s+/g, " ")).toBe(about.title);

    const art = page.locator(".about-stage img");
    await expect.poll(() => art.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    await expect(page.getByRole("link", { name: about.language === "de" ? "clemii auf GitHub" : "clemii on GitHub" })).toHaveAttribute("href", "https://github.com/decentralfreedom/clemii");
    await expect(page.getByRole("main").getByRole("link", { name: about.language === "de" ? "Zur Datenschutzerklärung" : "Read the privacy policy" })).toHaveAttribute("href", about.privacy);
    await expect(page.getByRole("main").getByRole("link", { name: /Discord/ })).toHaveAttribute("href", "https://discord.gg/8hbTnHF8yd");
    await expect(page.getByRole("main").getByRole("link", { name: /GitHub issue|Issue auf GitHub/ })).toHaveAttribute("href", "https://github.com/decentralfreedom/clemii/issues");
    await expect(page.getByRole("main").locator('a[href^="mailto:"]')).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 2, name: about.maker })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: about.vision })).toBeVisible();
    // The closing banner offers the download (on phones it hands off to the Mac instead).
    await expect(page.locator(".about-final .about-download-button")).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "LinkedIn" })).toHaveAttribute("href", "https://www.linkedin.com/in/clemens-kressmann/");
    const portrait = page.getByRole("img", { name: about.photo });
    await portrait.scrollIntoViewIfNeeded();
    await expect.poll(() => portrait.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    // Both brothers' profile pictures, filled circles.
    const faces = page.locator(".about-brothers .clemii-avatar img");
    await expect(faces).toHaveCount(2);
    for (const face of await faces.all()) await expect.poll(() => face.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth >= 128)).toBe(true);

    // Review captures, not comparisons: at CSS scale, because an iPhone's 3x full page
    // took 16 seconds per capture on a slow CI runner and timed the journey out.
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      await page.screenshot({ path: testInfo.outputPath(`about-${about.language}-${width}.png`), fullPage: true, scale: "css" });
    }

    // The footer's language switcher moves to the other language's about page.
    await expect(page.getByRole("navigation", { name: about.language === "de" ? "Sprache" : "Language" }).getByRole("link", { name: about.language === "de" ? "English" : "Deutsch" })).toHaveAttribute("href", about.counterpart);
    expect(errors).toEqual([]);
  });
}

test("ABOUT-002 both about pages are prerendered, indexable and described for search", async ({ browser, request }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    for (const about of pages) {
      const response = await page.goto(`${test.info().project.use.baseURL}${about.path}`);
      expect(response?.status()).toBe(200);
      await expect(page.locator("h1")).toBeVisible();
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /^index, follow/);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://clemii.com${about.path}`);
      await expect(page.locator('link[hreflang="en"]')).toHaveAttribute("href", "https://clemii.com/about");
      await expect(page.locator('link[hreflang="de"]')).toHaveAttribute("href", "https://clemii.com/de/ueber-clemii");
      await expect(page.locator('link[hreflang="x-default"]')).toHaveAttribute("href", "https://clemii.com/about");
      const data = (await page.locator('script[type="application/ld+json"]').allInnerTexts()).map((text) => JSON.parse(text));
      const aboutPage = data.find((item) => item["@type"] === "AboutPage");
      expect(aboutPage).toMatchObject({
        url: `https://clemii.com${about.path}`, inLanguage: about.language,
        isPartOf: { "@id": "https://clemii.com/#website" },
        mainEntity: {
          "@type": "Organization", "@id": "https://clemii.com/#organization", name: "clemii",
          founder: { "@type": "Person", name: "Clemens Kressmann" },
          sameAs: ["https://github.com/decentralfreedom/clemii", "https://discord.gg/8hbTnHF8yd"],
        },
      });
    }
  } finally { await context.close(); }
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("<loc>https://clemii.com/about</loc>");
  expect(sitemap).toContain("<loc>https://clemii.com/de/ueber-clemii</loc>");
});
