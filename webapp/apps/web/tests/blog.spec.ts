// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Blog journeys (docs/user-journeys/blog.md). They run against the fixture
// articles: CI generates them with
//   CLEMII_BLOG_CONTENT_DIR=scripts/blog/fixtures/content bun run blog:generate
// before building. With the committed content they skip.
import { expect, test } from "@playwright/test";
import { blogPosts } from "../shared/blog-posts.generated";

const article = "/blog/fixture-dictation-without-cloud";
test.skip(!blogPosts.some((post) => post.slug === "fixture-dictation-without-cloud"), "fixture articles are not generated");

test("BLOG-001 reads a prerendered article without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  const response = await page.goto(article);
  expect(response!.status()).toBe(200);
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator("h1")).toHaveText("Fixture article body heading");
  await expect(page.getByText("This fixture paragraph answers the question first.")).toBeVisible();
  // The byline shows one date: the update, since the fixture was updated after it was published.
  const byline = page.locator(".blog-byline");
  await expect(byline).toContainText("Updated November 10, 2026");
  await expect(byline).not.toContainText("Published");
  await expect(byline.locator("time")).toHaveAttribute("datetime", "2026-11-10");
  // An article never changed since it was published shows when it was published.
  await page.goto("/blog/fixture-dictation-commands");
  await expect(page.locator(".blog-byline")).toContainText("Published November 5, 2026");
  await expect(page.locator(".blog-byline")).not.toContainText("Updated");
  await page.goto(article);
  await expect(page.locator('meta[property="og:type"]')).toHaveAttribute("content", "article");
  const scripts = await page.locator('script[type="application/ld+json"]').allInnerTexts();
  const data = JSON.parse(scripts[0]!);
  expect(JSON.parse(scripts.at(-1)!)).toMatchObject({
    "@type": "BreadcrumbList",
    itemListElement: [
      { position: 1, name: "clemii", item: "https://clemii.com/" },
      { position: 2, name: "The clemii blog", item: "https://clemii.com/blog" },
      { position: 3, name: "Fixture article body heading" },
    ],
  });
  expect(data).toMatchObject({
    "@type": "BlogPosting", headline: "Fixture article body heading",
    datePublished: "2026-11-01T00:00:00Z", dateModified: "2026-11-10T00:00:00Z",
    author: { "@type": "Person", name: "Clemens Kressmann", url: "https://clemii.com/authors/clemens-kressmann" },
  });
  await context.close();
});

test("BLOG-002 hydrates without errors and keeps the article", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") problems.push(message.text()); });
  await page.goto(article);
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("This fixture paragraph answers the question first.")).toBeVisible();
  expect(problems).toEqual([]);
});

test("BLOG-003 offers the right download action for the device", async ({ page, isMobile }) => {
  await page.goto(article);
  const cta = page.locator(".blog-download-band");
  if (isMobile) {
    // Phones get the send-to-Mac handoff, never a disk image.
    await expect(cta.getByRole("button", { name: "Get clemii for Mac" })).toBeVisible();
    await expect(cta.locator('a[href$=".dmg"]')).toHaveCount(0);
  } else {
    // Each article's downloads are counted for it (PRD R10), with where the reader came from:
    // opened without a referrer, that is "direct" (DOWNLOAD-005).
    await expect(cta.getByRole("link", { name: "Download for Mac" })).toHaveAttribute("href", `/download?from=${encodeURIComponent(new URL(page.url()).pathname)}&via=direct`);
  }
});

test("BLOG-003 the download carries where the reader came from, and a campaign link's tags win", async ({ page, isMobile }) => {
  test.skip(isMobile, "Phones get the handoff, not a download link");
  const cta = page.locator(".blog-download-band").getByRole("link", { name: "Download for Mac" });
  await page.goto(article, { referer: "https://news.ycombinator.com/item?id=4242" });
  await expect(cta).toHaveAttribute("href", `/download?from=${encodeURIComponent(article)}&via=news.ycombinator.com`);
  await page.goto(`${article}?utm_source=newsletter&utm_medium=email`, { referer: "https://www.google.com/" });
  await expect(cta).toHaveAttribute("href", `/download?from=${encodeURIComponent(article)}&utm_source=newsletter&utm_medium=email`);
});

test("BLOG-004 links section headings and continues to related articles", async ({ page }) => {
  // No contents sidebar: headings carry their own anchors for links and search results.
  await page.goto(`${article}#frequently-asked-questions`);
  await expect(page.locator("#frequently-asked-questions")).toBeInViewport();
  await page.locator(".blog-related").getByRole("link", { name: /Second fixture heading/ }).click();
  await expect(page).toHaveURL(/\/blog\/fixture-dictation-commands$/);
  await expect(page.getByText("The second fixture links back")).toBeVisible();
});

test("BLOG-005 lists articles per language and keeps drafts and unknown slugs out", async ({ page, request }) => {
  await page.goto("/blog");
  await expect(page.getByRole("heading", { level: 1, name: "The clemii blog" })).toBeVisible();
  await expect(page.locator(".blog-card-grid .blog-card")).toHaveCount(3);
  await page.goto("/de/blog");
  await expect(page.getByRole("heading", { level: 1, name: "Der clemii Blog" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  for (const path of ["/blog/fixture-draft", "/blog/does-not-exist"]) {
    expect((await request.get(path)).status()).toBe(404);
  }
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("/blog/fixture-dictation-without-cloud");
  expect(sitemap).not.toContain("fixture-draft");
  const feed = await request.get("/blog/feed.xml");
  expect(feed.status()).toBe(200);
  expect(await feed.text()).toContain("<title>Fixture article body heading</title>");
});

test("BLOG-006 never scrolls sideways and applies no runtime filters", async ({ page }) => {
  await page.goto(article);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const filtered = await page.evaluate(() => [...document.querySelectorAll("*")]
    .filter((element) => getComputedStyle(element).filter !== "none")
    .map((element) => element.tagName));
  expect(filtered).toEqual([]);
});

test("BLOG-007 links bylines to a prerendered author profile with ProfilePage data", async ({ browser, page }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const plain = await context.newPage();
  expect((await plain.goto("/authors/clemens-kressmann"))!.status()).toBe(200);
  await expect(plain.locator("h1")).toHaveText("Clemens Kressmann");
  await expect(plain.locator('meta[property="og:type"]')).toHaveAttribute("content", "profile");
  const data = JSON.parse((await plain.locator('script[type="application/ld+json"]').allInnerTexts())[0]!);
  expect(data).toMatchObject({
    "@type": "ProfilePage",
    mainEntity: { "@type": "Person", name: "Clemens Kressmann", url: "https://clemii.com/authors/clemens-kressmann",
      image: "https://clemii.com/media/authors/clemens-kressmann.webp",
      sameAs: ["https://www.linkedin.com/in/clemens-kressmann/", "https://github.com/Powermama"] },
  });
  await expect(plain.locator(".blog-card-grid .blog-card")).toHaveCount(3);
  expect((await plain.request.get("/media/authors/clemens-kressmann.webp")).headers()["content-type"]).toBe("image/webp");
  await context.close();

  await page.goto(article);
  await page.locator(".blog-byline").getByRole("link", { name: "Clemens Kressmann" }).click();
  await expect(page).toHaveURL(/\/authors\/clemens-kressmann$/);
  await expect(page.locator(".blog-author-links").getByRole("link", { name: /LinkedIn/ })).toHaveAttribute("rel", "me noopener");
  expect((await page.request.get("/de/autoren/clemens-kressmann")).status()).toBe(200);
});

test("BLOG-008 keeps the way back and sharing in a quiet margin, with no contents sidebar", async ({ page, isMobile }) => {
  for (const path of [article, "/blog/fixture-dictation-commands"]) {
    await page.goto(path);
    await expect(page.locator("nav.blog-toc, .blog-sidebar, details.blog-toc-mobile")).toHaveCount(0);
    const back = await page.locator(".blog-article > .blog-back").boundingBox();
    // The chevron is an inline 16px icon, never a full-size SVG.
    expect((await page.locator(".blog-article > .blog-back .blog-arrow").boundingBox())!.width).toBeLessThanOrEqual(16);
    expect(back!.height).toBeLessThan(30);
    const prose = await page.locator(".article-prose").boundingBox();
    if (isMobile) {
      await expect(page.locator(".blog-share-margin")).toBeHidden();
      await expect(page.locator(".blog-share-end").getByRole("button").first()).toBeVisible();
    } else {
      // As on Notion: back link and sharing sit left of the text column.
      expect(back!.x + back!.width).toBeLessThan(prose!.x);
      // As on Notion, the text column is centred on the page, not beside the margin.
      if (page.viewportSize()!.width >= 1200) expect(Math.abs(prose!.x + prose!.width / 2 - page.viewportSize()!.width / 2)).toBeLessThan(2);
      const share = page.locator(".blog-share-margin");
      await expect(share.getByRole("link", { name: "Share on LinkedIn" })).toBeVisible();
      expect((await share.boundingBox())!.x + (await share.boundingBox())!.width).toBeLessThan(prose!.x);
      await expect(page.locator(".blog-share-end")).toBeHidden();
    }
  }
});

test("BLOG-009 serves the article artwork as the social preview and on cards; only a title image shows above the text", async ({ page, request }) => {
  await page.goto(article);
  const image = await page.locator('meta[property="og:image"]').getAttribute("content");
  expect(image).toMatch(/^https:\/\/clemii\.com\/blog\/covers\/fixture-dictation-without-cloud-[a-f0-9]{10}-social\.png$/);
  await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute("content", image!);
  const scripts = await page.locator('script[type="application/ld+json"]').allInnerTexts();
  const data = JSON.parse(scripts[0]!);
  expect(JSON.parse(scripts.at(-1)!)).toMatchObject({
    "@type": "BreadcrumbList",
    itemListElement: [
      { position: 1, name: "clemii", item: "https://clemii.com/" },
      { position: 2, name: "The clemii blog", item: "https://clemii.com/blog" },
      { position: 3, name: "Fixture article body heading" },
    ],
  });
  expect(data.image).toEqual([image]);
  const response = await request.get(new URL(image!).pathname);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("image/png");
  const png = await response.body();
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  // A drawn cover only repeats the title: it never appears above the text.
  await expect(page.locator('.blog-article img[src*="/blog/covers/"]')).toHaveCount(0);
  await expect(page.locator(".article-title-image")).toHaveCount(0);
  await page.goto("/blog");
  await expect(page.locator('.blog-card img[src*="/blog/covers/"][src$="-card.webp"]')).toHaveCount(3);

  // An article with a title image shows it above the text, as its first and most urgent picture,
  // and the same picture is its link preview and card.
  await page.goto("/blog/fixture-dictation-commands");
  const title = page.locator(".article-title-image img");
  await expect(title).toHaveAttribute("alt", "A fixture illustration of dictation commands.");
  await expect(title).toHaveAttribute("fetchpriority", "high");
  await expect(title).not.toHaveAttribute("loading", /.+/);
  await expect(title).toHaveAttribute("width", "1200");
  await expect(title).toHaveAttribute("height", "630");
  await expect(title).toHaveAttribute("srcset", /fixture-dictation-commands-title-image-[a-f0-9]{10}-680\.webp 680w, .+-1200\.webp 1200w$/);
  await expect.poll(() => title.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  const box = (await title.boundingBox())!;
  expect(box.y).toBeLessThan(page.viewportSize()!.height * 1.2);
  const social = await page.locator('meta[property="og:image"]').getAttribute("content");
  const socialPng = await (await request.get(new URL(social!).pathname)).body();
  expect([socialPng.readUInt32BE(16), socialPng.readUInt32BE(20)]).toEqual([1200, 630]);
  const titled = JSON.parse((await page.locator('script[type="application/ld+json"]').allInnerTexts())[0]!);
  expect(titled.image).toEqual([social]);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "index, follow, max-image-preview:large");
});

test("BLOG-010 opens an article image at full size over the article, and closes it again", async ({ page }) => {
  await page.goto(article);
  const figure = page.locator(".article-prose figure");
  await figure.scrollIntoViewIfNeeded();
  await expect.poll(() => figure.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  // The picture itself is the link; no extra line of text under it.
  const link = figure.getByRole("link", { name: /Open full-size image/ });
  await expect(link).toHaveAttribute("href", /-900\.webp$/);
  await expect(link).not.toHaveAttribute("target", /.+/);
  await expect(figure).not.toContainText("View full-size image");
  const scroll = await page.evaluate(() => window.scrollY);
  await link.click();
  // The reader stays on the article: the full size opens over it.
  const viewer = page.getByRole("dialog");
  await expect(viewer).toBeVisible();
  await expect.poll(() => viewer.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(900);
  await expect(page).toHaveURL(new RegExp(`${article}$`));
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await link.click();
  await viewer.click();
  await expect(viewer).toBeHidden();
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
});

test("BLOG-011 opens the author profile from the padded edge of the author card", async ({ page }) => {
  await page.goto(article);
  await page.locator(".blog-author-card").click({ position: { x: 10, y: 10 } });
  await expect(page).toHaveURL(/\/authors\/clemens-kressmann$/);
  await expect(page.locator("h1")).toHaveText("Clemens Kressmann");
});

test("BLOG-012 preserves selected article text while scrolling", async ({ page }) => {
  await page.goto(article);
  await page.waitForLoadState("networkidle");
  const selected = await page.locator(".article-prose > p").first().evaluate((paragraph) => {
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });
  expect(selected).not.toBe("");
  await page.locator("#frequently-asked-questions").evaluate((heading) => heading.scrollIntoView());
  await page.waitForTimeout(300);
  await expect.poll(() => page.evaluate(() => window.getSelection()!.toString())).toBe(selected);
});

test("BLOG-013 explains the editorial policy, linked from the footer", async ({ page, request }) => {
  await page.goto(article);
  await page.locator("footer").getByRole("link", { name: "Editorial policy" }).click();
  await expect(page).toHaveURL(/\/blog\/editorial-policy$/);
  await expect(page.getByRole("heading", { level: 1, name: "Editorial policy" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "How we use AI" })).toBeVisible();
  await expect(page.getByText("There are no affiliate links")).toBeVisible();
  expect((await request.get("/de/blog/redaktionelle-richtlinien")).status()).toBe(200);
  expect(await (await request.get("/sitemap.xml")).text()).toContain("/blog/editorial-policy");
});

test("BLOG-018 explains how we compare, linked from the footer and the editorial policy", async ({ page, request }) => {
  await page.goto(article);
  await page.locator("footer").getByRole("link", { name: "How we compare" }).click();
  await expect(page).toHaveURL(/\/blog\/how-we-compare$/);
  await expect(page.getByRole("heading", { level: 1, name: "How we compare" })).toBeVisible();
  await expect(page.getByRole("region", { name: "The method at a glance" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "No lab tests of other apps" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "What plays no part" })).toBeVisible();
  await expect(page.getByRole("link", { name: "benchmarks folder on GitHub" }))
    .toHaveAttribute("href", "https://github.com/decentralfreedom/clemii/tree/main/benchmarks");
  await expect(page.getByRole("link", { name: "hello@clemii.com" })).toHaveAttribute("href", "mailto:hello@clemii.com");
  // Both blogs exist in the fixtures, so the English and German pages name each other.
  await expect(page.locator('link[rel="alternate"][hreflang="de"]')).toHaveAttribute("href", "https://clemii.com/de/blog/so-wird-verglichen");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://clemii.com/blog/how-we-compare");
  await page.getByRole("link", { name: "editorial policy", exact: true }).click();
  await expect(page).toHaveURL(/\/blog\/editorial-policy$/);
  await page.getByRole("link", { name: "How we compare", exact: true }).first().click();
  await expect(page).toHaveURL(/\/blog\/how-we-compare$/);

  await page.goto("/de/blog/so-wird-verglichen");
  await expect(page.getByRole("heading", { level: 1, name: "So wird verglichen" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Was keine Rolle spielt" })).toBeVisible();
  await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute("href", "https://clemii.com/blog/how-we-compare");
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("<loc>https://clemii.com/blog/how-we-compare</loc>");
  expect(sitemap).toContain("<loc>https://clemii.com/de/blog/so-wird-verglichen</loc>");
});

test("BLOG-014 copies a command from a code block with one click", async ({ page, browserName }) => {
  if (browserName === "chromium") await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(article);
  const button = page.locator(".blog-code").first().getByRole("button", { name: "Copy code" });
  await expect(button).toHaveText("Copy");
  await button.click();
  await expect(button).toHaveText("Copied");
  await expect(page.getByRole("status").filter({ hasText: "Copied" })).toHaveCount(1);
  if (browserName === "chromium") expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("killall corespeechd");
  await expect(button).toHaveText("Copy", { timeout: 4000 });
  // Highlighted when the page is built: coloured tokens in the prerendered HTML, named by the language
  // on the left of the band; the copy above stayed the plain command, without the label.
  const [terminal, swift] = await page.locator(".blog-code").all();
  await expect(terminal!.locator(".blog-code-lang")).toHaveText("Terminal");
  await expect(swift!.locator(".blog-code-lang")).toHaveText("Swift");
  await expect(swift!.locator("pre code span[style*='color']").filter({ hasText: /^import$/ })).toHaveCount(1);
  expect(await swift!.locator("pre code span[style*='color']").count()).toBeGreaterThan(5);
  expect(await swift!.locator(".blog-code-lang").evaluate((label) => {
    const style = getComputedStyle(label);
    return style.userSelect || style.webkitUserSelect;
  })).toBe("none");
  if (browserName === "chromium") {
    await swift!.getByRole("button", { name: "Copy code" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe([
      "import AVFoundation", "", "// Ask once; macOS remembers the answer.",
      "let granted = await AVCaptureDevice.requestAccess(for: .audio)", 'print("Microphone access: \\(granted)")',
    ].join("\n"));
  }
  // The button sits in a band above the code: it never covers a line, on a phone either.
  // The label shares the band, centred with the button, clear of it and of the code.
  for (const block of await page.locator(".blog-code").all()) {
    // A small visible button, a 44px touch target around it.
    const hit = await block.getByRole("button").evaluate((el) => {
      const after = getComputedStyle(el, "::after"); const box = el.getBoundingClientRect();
      return { visible: box.height, target: box.height - parseFloat(after.top) - parseFloat(after.bottom) };
    });
    expect(hit.visible).toBeLessThanOrEqual(30);
    expect(hit.target).toBeGreaterThanOrEqual(44);
    const buttonBox = (await block.getByRole("button").boundingBox())!;
    const labelBox = (await block.locator(".blog-code-lang").boundingBox())!;
    const codeTop = await block.locator("pre code").evaluate((code) => code.getBoundingClientRect().top);
    expect(buttonBox.y + buttonBox.height).toBeLessThanOrEqual(codeTop);
    expect(labelBox.y + labelBox.height).toBeLessThanOrEqual(codeTop);
    expect(Math.abs(labelBox.y + labelBox.height / 2 - (buttonBox.y + buttonBox.height / 2))).toBeLessThanOrEqual(1);
    expect(labelBox.x + labelBox.width).toBeLessThan(buttonBox.x);
  }
});

test("BLOG-015 lists articles as cards with artwork and filters them by topic", async ({ page, request }) => {
  await page.goto("/blog");
  const cards = page.locator(".blog-card-grid .blog-card");
  await expect(cards).toHaveCount(3);
  const image = cards.first().locator("img.blog-card-image");
  await expect(image).toBeVisible();
  expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(800);
  const cover = (await request.get((await image.getAttribute("src"))!)).headers();
  expect(cover["content-type"]).toBe("image/webp");
  // The CMS, on a clemii.com subdomain, shows covers as thumbnails; the pages themselves stay on this origin.
  expect(cover["cross-origin-resource-policy"]).toBe("same-site");
  expect((await request.get("/blog")).headers()["cross-origin-resource-policy"]).toBe("same-origin");
  await expect(cards.first().locator(".blog-card-topic")).toHaveText("Dictation without the cloud");
  const topics = page.getByRole("group", { name: "Topics" });
  await expect(topics.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  await topics.getByRole("button", { name: "Dictation without the cloud" }).click();
  await expect(topics.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "false");
  await expect(cards).toHaveCount(2);
});

test("BLOG-016 lines up the author page's way back, profile and articles on the blog index's left edge", async ({ page }) => {
  await page.goto("/blog");
  const indexEdge = await page.locator(".blog-card").first().evaluate((element) => element.getBoundingClientRect().left);
  for (const path of ["/authors/clemens-kressmann", "/de/autoren/clemens-kressmann"]) {
    await page.goto(path);
    const edges = await page.evaluate(() => [".blog-back", ".blog-author-avatar", ".blog-author-bio", ".blog-author-links", ".blog-author-section", ".blog-card"]
      .map((selector) => [selector, document.querySelector(selector)!.getBoundingClientRect().left] as const));
    for (const [selector, left] of edges) expect(Math.abs(left - indexEdge), `${path} ${selector}`).toBeLessThanOrEqual(1);
    // The bio keeps a reading width instead of running under the whole card grid.
    expect(await page.locator(".blog-author-bio").evaluate((element) => element.getBoundingClientRect().width)).toBeLessThanOrEqual(680);
  }
});

test("BLOG-017 draws charts as labelled exhibits with real text and a data table, readable on phones", async ({ browser, page }) => {
  const charts = "/blog/fixture-speech-model-charts";
  // Prerendered: the drawing and every number are in the page without JavaScript.
  const context = await browser.newContext({ javaScriptEnabled: false });
  const plain = await context.newPage();
  await plain.goto(charts);
  await expect(plain.locator("figure.blog-chart")).toHaveCount(4);
  await expect(plain.locator('figure.blog-chart[data-chart="bar"]').first().locator("svg text").filter({ hasText: "4.63" })).toHaveCount(1);
  await expect(plain.locator('figure.blog-chart[data-chart="scatter"] svg circle.is-highlight')).toHaveCount(2);
  await context.close();

  await page.goto(charts);
  const bar = page.locator('figure.blog-chart[data-chart="bar"]').first();
  // The drawing is one image named by its action title.
  await expect(bar.getByRole("img", { name: "Parakeet Ultra made 11% fewer errors than Parakeet v3 in English and 17% fewer in German." })).toBeVisible();
  await expect(bar.locator(".blog-chart-subtitle")).toHaveText("Word error rate, %, lower is better · 100 FLEURS clips per language, MacBook Pro M5");
  await expect(bar.locator(".blog-chart-foot")).toContainText("Source: clemii benchmark");
  // Every number is in a table under "Show the data".
  const table = bar.getByRole("table");
  await expect(table).toBeHidden();
  await bar.getByText("Show the data").click();
  await expect(table.getByRole("row", { name: "Parakeet Ultra 4.63 3.96" })).toBeVisible();
  await expect(table.getByRole("columnheader")).toHaveText(["Word error rate, %", "English", "German"]);
  const scatter = page.locator('figure.blog-chart[data-chart="scatter"]').first();
  await scatter.getByText("Show the data").click();
  await expect(scatter.getByRole("row", { name: "Whisper base 96 11.20" })).toBeVisible();

  // No sideways scrolling, every label inside its drawing, and no text below 12px as shown.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const texts = await page.evaluate(() => [...document.querySelectorAll(".blog-chart-svg text")].filter((text) => getComputedStyle(text.closest(".blog-chart-labels") ?? text).display !== "none").map((text) => {
    const box = text.getBoundingClientRect();
    const svg = text.closest("svg")!.getBoundingClientRect();
    return {
      text: text.textContent, size: parseFloat(getComputedStyle(text).fontSize) * (text as SVGTextElement).getScreenCTM()!.a,
      inside: box.left >= svg.left - 1 && box.right <= svg.right + 1,
    };
  }));
  expect(texts.length).toBeGreaterThan(30);
  expect(texts.filter((text) => text.size < 12 || !text.inside)).toEqual([]);
  // Scatter labels at phone and desktop widths: none over another, over any marker, or outside
  // the plot, each beside its own marker (or joined to it by a leader line), as the browser draws them.
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const problems = await page.evaluate(() => [...document.querySelectorAll('figure.blog-chart[data-chart="scatter"] svg')].flatMap((svg, chart) => {
      const shown = (node: Element) => getComputedStyle(node.closest(".blog-chart-labels") ?? node).display !== "none";
      const plot = svg.getBoundingClientRect();
      const texts = [...svg.querySelectorAll(".blog-chart-point-label, .blog-chart-point-number")].filter(shown).map((node) => ({ text: node.textContent!, box: node.getBoundingClientRect() }));
      const markers = [...svg.querySelectorAll("circle")].map((node) => {
        const box = node.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2, r: box.width / 2 };
      });
      const leaders = [...svg.querySelectorAll(".blog-chart-leader")].filter(shown).map((node) => node.getBoundingClientRect());
      const gap = (box: DOMRect, x: number, y: number) => Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
      const crosses = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
      const found: string[] = [];
      texts.forEach(({ text, box }, index) => {
        const where = `chart ${chart + 1} at ${innerWidth}px: ${text}`;
        if (box.left < plot.left - 0.5 || box.right > plot.right + 0.5) found.push(`${where} leaves the plot`);
        for (const other of texts.slice(index + 1)) if (crosses(box, other.box)) found.push(`${where} over ${other.text}`);
        for (const marker of markers) if (gap(box, marker.x, marker.y) < marker.r) found.push(`${where} over a marker`);
        // Beside some marker within 8px, or at the end of a leader line.
        const near = markers.some((marker) => gap(box, marker.x, marker.y) <= marker.r + 8);
        const led = leaders.some((line) => line.left >= box.left - 10 && line.right <= box.right + 10 && (Math.abs(line.bottom - box.bottom) < 2 || Math.abs(line.top - box.top) < 2 || Math.abs(line.bottom - box.top) < 2 || Math.abs(line.top - box.bottom) < 2));
        if (!near && !led) found.push(`${where} is away from every marker`);
      });
      return found;
    }));
    expect(problems).toEqual([]);
  }
});

test("BLOG-019 an article's former address answers 301 straight to its current one, which the browser shows", async ({ page, request }) => {
  const old = await request.get("/blog/fixture-old-dictation-commands?ref=old-link", { maxRedirects: 0 });
  expect(old.status()).toBe(301);
  expect(old.headers()["location"]).toBe("/blog/fixture-dictation-commands?ref=old-link");
  const response = await page.goto("/blog/fixture-old-dictation-commands");
  expect(response!.status()).toBe(200);
  await expect(page).toHaveURL(/\/blog\/fixture-dictation-commands$/);
  await expect(page.locator("h1")).toHaveCount(1);
  // The old address is not listed for search engines.
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain("fixture-old-dictation-commands");
});
