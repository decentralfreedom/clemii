import { expect, test } from "@playwright/test";

test("LANDING-VM-006 tells the same story in German at /de/verified-messages", async ({ page, browser, baseURL }, testInfo) => {
  const plain = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const reader = await plain.newPage();
  for (const [path, lang, title] of [
    ["/verified-messages", "en", "Verified Messages - Signed message history with clemii"],
    ["/de/verified-messages", "de", "Verified Messages - Signierter Verlauf deiner Nachricht"],
  ] as const) {
    expect((await reader.goto(path))!.status()).toBe(200);
    await expect(reader.locator("html")).toHaveAttribute("lang", lang);
    await expect(reader).toHaveTitle(title);
    await expect(reader.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://clemii.com${path}`);
    await expect(reader.locator('link[hreflang="en"]')).toHaveAttribute("href", "https://clemii.com/verified-messages");
    await expect(reader.locator('link[hreflang="de"]')).toHaveAttribute("href", "https://clemii.com/de/verified-messages");
    const image = await reader.locator('meta[property="og:image"]').getAttribute("content");
    expect(image).toBe(`https://clemii.com/social/verified-messages${lang === "de" ? "-de" : ""}.png`);
    const preview = await (await reader.request.get(new URL(image!).pathname)).body();
    expect([preview.readUInt32BE(16), preview.readUInt32BE(20)]).toEqual([1200, 630]);
  }
  expect(await (await reader.request.get("/sitemap.xml")).text()).toContain("<loc>https://clemii.com/de/verified-messages</loc>");
  // Every way to the page from a German page leads to the German one.
  await reader.goto("/de");
  await expect(reader.locator('a[href="/verified-messages"]')).toHaveCount(0);
  expect(await reader.locator('a[href="/de/verified-messages"]').count()).toBeGreaterThanOrEqual(4);
  await plain.close();

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/de/verified-messages");
  await expect(page.getByRole("heading", { level: 1, name: "Deine Stimme ist mehr als ein Post." })).toBeVisible();
  // Nothing visible or spoken is left in English.
  const words = /\b(?:your|the|audio stays|listening|record|share|verify|signed|captured|views|public domain|skip to)\b/i;
  const story = page.getByRole("region", { name: "Gib deinen Worten ihre Geschichte mit." });
  for (const stage of ["Aufnehmen", "Teilen", "Prüfen"]) {
    await story.getByRole("button", { name: stage, exact: true }).click();
    const text = await page.locator("main").evaluate((main) => [
      (main as HTMLElement).innerText,
      ...[...main.querySelectorAll("[aria-label], [alt]")].map((element) => `${element.getAttribute("aria-label") ?? ""} ${element.getAttribute("alt") ?? ""}`),
    ].join("\n"));
    expect(text).not.toMatch(words);
    expect(text).not.toMatch(/\u2014/);
  }
  await story.getByRole("button", { name: "Teilen", exact: true }).click();
  await story.getByRole("link", { name: "- verifiziert von clemii" }).click();
  const proof = page.getByRole("article", { name: "Beispiel einer Verified Message" });
  await expect(proof).toBeFocused();
  await expect(proof.locator("li")).toHaveCount(3);
  await expect(page.getByText("Deine Aufnahme bleibt auf deinem Mac.")).toBeVisible();
  await expect(page.getByText("Verified Messages sind optional.")).toBeVisible();
  // The headings keep their two lines down to the narrowest phone, and nothing overflows, also
  // in the wider letters of Android and Linux, which this computer may not use by itself.
  for (const [width, font] of [[320, ""], [390, ""], [768, ""], [1280, ""], [320, "Arial"], [361, "Arial"], [768, "Arial"]] as const) {
    if (font) await page.addStyleTag({ content: `* { font-family: ${font} !important }` });
    await page.setViewportSize({ width, height: 844 });
    for (const heading of await page.locator("main h1, main h2").all()) {
      const lines = await heading.evaluate((element) => Math.round(element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight)));
      expect([width, await heading.innerText(), lines]).toEqual([width, await heading.innerText(), 2]);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await page.screenshot({ path: testInfo.outputPath(`verified-de-${width}${font}.png`), fullPage: true });
  }
  await page.getByRole("contentinfo").getByRole("navigation", { name: "Sprache" }).getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL(/[^e]\/verified-messages$/);
  await expect(page.getByRole("heading", { level: 1, name: "Make your voice more than a post." })).toBeVisible();
});

test("LANDING-VM-003 follows one message through the illustrated story", async ({ page, isMobile }, testInfo) => {
  const errors: string[] = [];
  const externalImages: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (request.resourceType() === "image" && new URL(request.url()).origin !== new URL(page.url()).origin) externalImages.push(request.url());
  });
  await page.goto("/verified-messages");
  await expect(page.getByRole("heading", { level: 1, name: "Make your voice more than a post." })).toBeVisible();
  // "A person? An imitation?": clemii's brothers, baked from the hero's own figures, ask it now.
  const brothers = page.getByRole("img", { name: /clemii's two superhero brothers/ });
  await expect.poll(() => brothers.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  await expect(brothers).toHaveAttribute("src", /\/assets\/brothers-question-[\w-]+\.webp$/);
  await expect(page.locator(".vm-question-one")).toHaveText("a person?");
  await expect(page.locator(".vm-question-two")).toHaveText("an imitation?");
  // The old opening's photograph, its credit and its licence are gone.
  await expect(page.locator(".vm-opening figcaption, .vm-opening canvas, img[src*='robot-portrait']")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "CC BY-SA 4.0" })).toHaveCount(0);
  const art = (await page.locator(".vm-portrait-art").boundingBox())!;
  expect(art.x + art.width).toBeLessThanOrEqual(await page.evaluate(() => document.documentElement.clientWidth) + 1);
  await page.locator(".vm-opening").screenshot({ path: testInfo.outputPath("verified-opening.png") });

  const story = page.getByRole("region", { name: "Let your words carry their story." });
  await story.getByRole("button", { name: "Record", exact: true }).click();
  // The artwork can overlap the composition, but never its heading or controls.
  const heading = (await story.getByRole("heading", { level: 2 }).boundingBox())!;
  const player = (await story.locator(".message-story-window").boundingBox())!;
  expect(heading.y + heading.height).toBeLessThan(player.y);
  const artwork = story.getByRole("img", { name: /Paul Klee/ });
  await expect.poll(() => artwork.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  await expect(artwork).toHaveAttribute("src", /\/assets\/twittering-machine-[\w-]+\.webp$/);
  await expect(page.locator('img[src*="liberty"], img[src*="aristotle"], img[src*="steve-jobs"], img[src*="public-portrait"]')).toHaveCount(0);
  await expect(story.getByText("Listening on your Mac")).toBeVisible();
  await expect(story.locator(".message-record time")).toHaveAttribute("datetime", "2026-11-04T10:42:08Z");
  await story.screenshot({ path: testInfo.outputPath("story-record.png") });

  await story.getByRole("button", { name: "Share", exact: true }).click();
  await expect(story.getByLabel("Illustrative shared message").locator(".message-post-content")).toContainText("Let’s build something that matters, together.");
  await expect(story.locator(".message-post-content").getByRole("link", { name: "- verified by clemii" })).toBeVisible();
  const avatar = story.getByRole("img", { name: "clemii, the mascot" });
  await expect(avatar).toBeVisible();
  // A real profile picture: a filled circle whose picture is sharp on a 2x screen.
  await expect.poll(() => avatar.evaluate((element) => {
    const picture = element.querySelector("img")!, box = element.getBoundingClientRect();
    return { round: getComputedStyle(element).borderRadius, square: box.width === box.height, sharp: picture.complete && picture.naturalWidth >= box.width * 2, filled: picture.getBoundingClientRect().width === box.width };
  })).toEqual({ round: "50%", square: true, sharp: true, filled: true });
  await avatar.screenshot({ path: testInfo.outputPath("story-avatar.png") });
  await expect(story.getByText("clemii", { exact: true })).toBeVisible();
  await expect(story.getByText("@heyclemii", { exact: true })).toBeVisible();
  await expect(story.locator(".message-post-content br")).toHaveCount(0);
  await expect(story.getByText(/Illustrative record and times/)).toHaveCount(0);
  await story.screenshot({ path: testInfo.outputPath("story-share.png") });
  const link = story.getByRole("link", { name: "- verified by clemii" });
  await link.focus();
  await page.keyboard.press("Enter");
  const proof = page.getByRole("article", { name: "Illustrative Verified Message" });
  await expect(proof).toBeFocused();
  await expect(proof.getByRole("heading", { name: "Verified clemii message" })).toBeVisible();
  await expect(story.getByText("Illustration", { exact: true })).toBeVisible();
  await expect(proof.locator("blockquote")).toHaveText("Let’s build something that matters, together.");
  await expect(proof.locator("li")).toHaveCount(3);
  await expect(proof.locator("time")).toHaveText(["10:42:08 UTC", "10:42:26 UTC", "10:42:27 UTC"]);
  await story.screenshot({ path: testInfo.outputPath("story-verify.png") });
  await expect(proof.getByText("See the recorded edit")).toHaveCount(0);
  await expect(proof.getByText(/No audio attached/)).toBeVisible();
  await expect(story.getByText("About this illustration & your privacy")).toHaveCount(0);
  await expect(page.getByText("Verified Messages are optional.")).toBeVisible();
  if (!isMobile) {
    const download = page.locator(".vm-download");
    await download.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    const colors = await download.evaluate(el => ({ background: getComputedStyle(el).backgroundColor, text: getComputedStyle(el).color }));
    await download.hover();
    await expect(download).toHaveCSS("background-color", colors.background);
    await expect(download).toHaveCSS("color", colors.text);
  }
  if (isMobile) await expect(page.locator(".vm-download").first()).toBeVisible();
  else await expect(page.getByRole("link", { name: "Download clemii", exact: true }).first()).toHaveAttribute("href", `/download?from=${encodeURIComponent(new URL(page.url()).pathname)}&via=direct`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  expect(externalImages).toEqual([]);
  expect(errors).toEqual([]);
});

test("LANDING-VM-004 keeps the story usable without WebGL or motion", async ({ page, browserName }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...args: unknown[]) {
      if (kind === "webgl2" || kind === "webgl") return null;
      return Reflect.apply(original, this, [kind, ...args]);
    } as typeof original;
  });
  await page.goto("/verified-messages");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeAttached();
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#vm-main$/);
  // The opening is a baked picture: nothing to fall back from, and no canvas.
  const brothers = page.getByRole("img", { name: /clemii's two superhero brothers/ });
  await expect.poll(() => brothers.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  await expect(page.locator(".vm-opening canvas")).toHaveCount(0);
  await expect(page.getByRole("article", { name: "Illustrative Verified Message" })).toBeVisible();
  await expect(page.getByRole("button", { name: /(?:Play|Pause|Replay) illustration/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Record", exact: true }).click();
  await expect(page.getByText("Listening on your Mac")).toBeVisible();
  await expect(page.locator(".message-story-scene")).toHaveCSS("animation-name", "none");
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await page.getByRole("link", { name: "- verified by clemii" }).click();
  const proof = page.getByRole("article", { name: "Illustrative Verified Message" });
  await expect(proof).toBeFocused();
  await expect(proof.locator("li")).toHaveCount(3);
});

test("LANDING-VM-005 plays once, pauses away from view and supports replay", async ({ page }) => {
  await page.goto("/verified-messages");
  const player = page.locator(".message-story-player");
  const window = page.locator(".message-story-window");
  await window.scrollIntoViewIfNeeded();
  await expect(player).toHaveAttribute("data-running", "true");
  await page.getByRole("button", { name: "Pause illustration" }).click();
  await expect(player).toHaveAttribute("data-running", "false");
  await expect(page.getByText("Listening on your Mac")).toBeVisible();
  await page.getByRole("button", { name: "Play illustration" }).click();
  await expect(page.getByLabel("Illustrative shared message")).toBeVisible({ timeout: 6500 });
  await page.evaluate(() => scrollTo(0, 0));
  await expect(player).toHaveAttribute("data-running", "false");
  await page.waitForTimeout(1500); // Prove the paused offscreen scene does not advance.
  await expect(player).toHaveAttribute("data-phase", "share");
  await window.scrollIntoViewIfNeeded();
  await expect(player).toHaveAttribute("data-running", "true");
  await expect(page.getByRole("article", { name: "Illustrative Verified Message" })).toBeVisible({ timeout: 6500 });
  await expect(page.getByRole("button", { name: "Replay illustration" })).toBeVisible({ timeout: 6500 });
  await expect(player).toHaveAttribute("data-running", "false");
  await page.getByRole("button", { name: "Replay illustration" }).click();
  await expect(page.getByText("Listening on your Mac")).toBeVisible();
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(player).toHaveAttribute("data-running", "false");
  await expect(page.getByRole("button", { name: "Play illustration" })).toBeVisible();
});
