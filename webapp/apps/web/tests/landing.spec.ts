import { expect, test, type Page } from "@playwright/test";
import { latestRelease, releases } from "../shared/releases";

/** The hero's CSS entrance has run to its end. */
const entranceDone = (page: Page, timeout = 15000) => page.waitForFunction(() =>
  document.querySelector(".landing-hero")!.getAnimations({ subtree: true }).every(animation => animation.playState === "finished"), null, { timeout });

test("renders the visual landing page with a clear download", async ({ page, isMobile }, testInfo) => {
  // Waits for the whole entrance with the living hero drawing, which hosted Linux
  // renders with software WebGL; every step waits behind those frames.
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "The voice layer for your Mac." })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
  const download = page.locator(".landing-download").first();
  if (isMobile) {
    await expect(download).toHaveText("Get clemii for Mac");
    await expect(download).toHaveAttribute("aria-haspopup", "dialog");
  } else {
    // Counted at /download (PRD R10), which redirects to the exact immutable DMG. A visit
    // opened without a referrer carries "direct" (DOWNLOAD-005).
    await expect(download).toHaveAttribute("href", "/download?from=%2F&via=direct");
    await expect(page.getByRole("link", { name: "Download", exact: true })).toHaveAttribute("href", await download.getAttribute("href") as string);
  }
  await expect(page.getByRole("img", { name: /clemii connects your voice/ })).toBeVisible();
  await expect(page.getByText("Free alpha for Apple silicon Macs")).toBeVisible();
  await expect(page.getByRole("tablist")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /replay|skip intro/i })).toHaveCount(0);
  await expect(page.getByText("All on your Mac", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Legal notice" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "A few things to know." })).toBeVisible();
  await entranceDone(page);
  await expect(download).toHaveCSS("background-color", "rgb(36, 39, 43)");
  await expect(download).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(page.locator(".hero-download-area")).toHaveCSS("filter", "none");
  const icon = await page.locator(".orbit-figma").boundingBox();
  const button = await download.boundingBox();
  expect(icon!.y + icon!.height + 12).toBeLessThan(button!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  expect(errors).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("visual-landing.png"), fullPage: true, scale: "css" });
});

test.describe("FAQ", () => {
  // The page scrolls smoothly; a click computed while Playwright's own scroll
  // still glides can miss on slow CI machines. The FAQ's behaviour does not
  // depend on motion, so check it as a reduced-motion visitor, who scrolls
  // instantly (styles.css).
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("explains hardware, offline limits, the optional cloud engine and the beta with native disclosures", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".hero-introduction").getByText("Think out loud, and your Mac keeps up.")).toBeVisible();
    const hardware = page.locator("summary").filter({ hasText: "Will it work on my Mac?" });
    await hardware.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText(/An 8 GB Mac can run transcription/)).toBeVisible();
    await expect(page.getByText(/macOS 15 or later/)).toBeVisible();
    await page.locator("summary").filter({ hasText: "Does it work offline?" }).click();
    await expect(page.getByText(/You only need an internet connection for web search or browsing/)).toBeVisible();
    // Local by default; the user's own ChatGPT plan is opt-in, and the answer says exactly what goes to OpenAI.
    await page.locator("summary").filter({ hasText: "Does anything leave my Mac?" }).click();
    const cloud = page.getByText(/^Not by default\. Your voice is always transcribed on your Mac and the audio never leaves it\./);
    await expect(cloud).toBeVisible();
    await expect(cloud).toContainText("your own ChatGPT plan");
    await expect(cloud).toContainText("Live Write sends the text you dictated with your writing style and vocabulary, never your screen.");
    await expect(cloud).toContainText("a screenshot of that window");
    await page.locator("summary").filter({ hasText: "What can the assistant do?" }).click();
    await expect(page.getByText(/Complex tasks may still need your help/)).toBeVisible();
  });
});

test("keeps the landing usable when WebGL is unavailable", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...args: unknown[]) {
      if (kind === "webgl2" || kind === "webgl") return null;
      return Reflect.apply(original, this, [kind, ...args]);
    } as typeof original;
  });
  await page.goto("/");
  await expect(page.locator(".core-fallback")).toHaveCSS("opacity", "1");
  await expect(page.locator(".orbit-app").first()).toHaveCSS("opacity", "1");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator(".landing-download").first()).toBeVisible();
  await expect(page.locator(".clemii-core canvas")).toHaveCount(0);
  const companion = page.getByRole("img", { name: /small clemii cameo/ });
  await companion.scrollIntoViewIfNeeded();
  await expect(companion.locator("img")).toBeVisible();
  await expect(companion.locator("canvas")).toHaveCount(0);
});

test("keeps the visual and download visible when the scene module fails", async ({ page }) => {
  await page.route(/ClemiiScene.*\.js/, route => route.abort());
  await page.goto("/");
  await expect(page.locator(".clemii-core")).toHaveAttribute("data-scene", "fallback");
  await expect(page.locator(".core-fallback")).toHaveCSS("opacity", "1");
  await expect(page.locator(".orbit-app").first()).toHaveCSS("opacity", "1");
  await expect(page.locator(".landing-download").first()).toBeVisible();
});

test("respects reduced motion while preserving the complete page", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator(".orbit-app").first()).toHaveCSS("animation-name", "none");
  await entranceDone(page);
  await expect(page.locator(".landing-download").first()).toBeVisible();
  await page.locator(".thought-art").evaluate(el => {
    window.scrollTo({ top: scrollY + el.getBoundingClientRect().top - innerHeight * .62, behavior: "instant" });
  });
  const listener = page.getByRole("img", { name: /small clemii cameo/ });
  await expect(listener.locator("img")).toBeVisible();
  await expect(listener.locator("canvas")).toHaveCount(0);
  await expect(page.locator(".story-bridge")).toHaveCSS("animation-name", "none");
  const collage = page.locator(".provenance-collage");
  await collage.scrollIntoViewIfNeeded();
  const fragment = collage.locator(".press-echo");
  const originalFragmentPosition = await fragment.evaluate(el => getComputedStyle(el).translate);
  await collage.hover();
  await expect(fragment).toHaveCSS("translate", originalFragmentPosition);
});

test("keeps the page usable when Escape is pressed during the entrance", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.keyboard.press("Escape");
  await entranceDone(page);
  await expect(page.locator(".orbit-app").first()).toHaveCSS("opacity", "1");
});

test("keeps the mascot cameo within the artwork as the page scrolls", async ({ page }, testInfo) => {
  await page.goto("/");
  const companion = page.getByRole("img", { name: /small clemii cameo/ });
  const art = page.locator(".thought-art");
  await art.scrollIntoViewIfNeeded();
  await expect(companion.locator("img")).toBeVisible();
  await expect(companion.locator("canvas")).toHaveCount(0);
  const relativeTop = () => companion.evaluate(el => el.getBoundingClientRect().top - el.closest(".thought-art")!.getBoundingClientRect().top);
  const before = await relativeTop();
  await page.mouse.wheel(0, 150);
  await expect.poll(relativeTop).toBeCloseTo(before, 1);
  // Read both rectangles in the same frame while native scrolling settles.
  const { cameoBox, artBox } = await companion.evaluate(el => ({
    cameoBox: el.getBoundingClientRect().toJSON(),
    artBox: el.closest(".thought-art")!.getBoundingClientRect().toJSON(),
  }));
  expect(cameoBox.x).toBeGreaterThan(artBox.x);
  expect(cameoBox.x + cameoBox.width).toBeLessThan(artBox.x + artBox.width);
  expect(cameoBox.y).toBeGreaterThan(artBox.y);
  expect(cameoBox.y + cameoBox.height).toBeLessThan(artBox.y + artBox.height);
  expect(cameoBox.width / artBox.width).toBeLessThan(.28);
  await art.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("mascot-cameo.png") });
});

test("keeps download colors and position on hover and press", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "Touch has no hover state");
  // The hero draws every frame while it is on screen, and CI renders WebGL in software:
  // each hover and press then took up to two seconds and the journey ran out of time.
  // These buttons look the same with less motion, where the hero stands still.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await entranceDone(page);
  for (const button of await page.locator(".site-header-download, .landing-download").all()) {
    await button.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    const original = await button.boundingBox();
    const colors = await button.evaluate(el => {
      const style = getComputedStyle(el);
      return { background: style.backgroundColor, foreground: style.color };
    });
    await button.hover();
    await expect(button).toHaveCSS("background-color", colors.background);
    await expect(button).toHaveCSS("color", colors.foreground);
    await expect(button).toHaveCSS("translate", "none");
    // Moving away with the button held drags a link, and Chromium can hold the next mouse
    // event until that drag ends. This journey is about the pressed look, so the press is
    // cancelled by moving off without starting a drag.
    await button.evaluate(el => el.setAttribute("draggable", "false"));
    await page.mouse.down();
    await expect(button).toHaveCSS("background-color", colors.background);
    await expect(button).toHaveCSS("color", colors.foreground);
    const pressed = await button.boundingBox();
    expect(pressed!.y).toBeCloseTo(original!.y, 1);
    await page.mouse.move(0, 0);
    await page.mouse.up();
    await page.keyboard.press("Tab");
    await button.focus();
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS("outline-style", "solid");
  }
});

test("downloads the notarized alpha and stays on the page", async ({
  browserName, context, page, isMobile,
}, testInfo) => {
  // The newest listed release: the release workflow lists each one once its
  // notarized download is published and verified (macos/release-notes).
  const current = latestRelease!;
  const downloadURL = `https://updates.clemii.com/downloads/clemii-${current.version}-build.${current.build}.dmg`;
  expect(current.downloadURL).toBe(downloadURL);
  // A route sees only the first request of a redirect, so the DMG's own address
  // cannot be intercepted: the browser would fetch the real download. Instead the
  // website answers /download (and counts it), and the test serves the DMG it
  // redirects to, as the CDN would.
  const redirects: string[] = [];
  await context.route("**/download?from=*", async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    redirects.push(response.headers()["location"] ?? `status ${response.status()}`);
    await route.fulfill({
      status: 200,
      body: "test dmg",
      headers: {
        "content-type": "application/x-apple-diskimage",
        "content-disposition": `attachment; filename="${current.downloadName}"`,
        "cache-control": "public,max-age=31536000,immutable",
      },
    });
  });
  await page.goto("/");
  if (isMobile) {
    await page.locator(".landing-download").first().click();
    await expect(page.getByRole("dialog", { name: "Meet you on your Mac." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Email myself the link" })).toHaveAttribute("href", /^mailto:/);
    return;
  }
  // The button goes through /download, where the website counts the download and
  // sends the browser to the exact immutable DMG, never from a cache. (The browser's
  // download manager makes that first request, so the page does not report it.)
  await expect(page.getByRole("link", { name: "Download for Mac" }).first()).toHaveAttribute("href", "/download?from=%2F&via=direct");
  // The visitor stays on this page: Safari asks "Allow downloads?" in the tab that started the download.
  let newTabs = 0;
  context.on("page", () => newTabs++);
  const downloadPromise = browserName === "webkit" ? undefined : page.waitForEvent("download");
  await page.getByRole("link", { name: "Download for Mac" }).first().click();
  await expect.poll(() => redirects).toEqual([downloadURL]);
  const redirect = await page.request.get("/download?from=%2F", { maxRedirects: 0 });
  expect(redirect.status()).toBe(302);
  expect(redirect.headers()["location"]).toBe(downloadURL);
  expect(redirect.headers()["cache-control"]).toBe("no-store");
  if (downloadPromise) {
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`clemii-${current.version}-build.${current.build}.dmg`);
    await download.cancel();
  }
  await expect(page).toHaveURL(/\/$/);
  expect(newTabs).toBe(0);
  // The matching release notes, reached from the release index.
  const releasePage = page;
  await releasePage.goto(`/releases/${current.slug}`);
  await expect(releasePage.getByRole("heading", { level: 1, name: current.title })).toBeVisible();
  // clemii is open source already: no note promises it for the future.
  await expect(releasePage.getByText(/open-source the app in the future/)).toHaveCount(0);
  if (current.notes.length) await expect(releasePage.getByRole("heading", { name: "Good to know" })).toBeVisible();
  await expect(releasePage.getByText(new RegExp(`Build ${current.build}\\b`))).toBeVisible();
  await expect(releasePage.getByText(/xattr|com\.apple\.quarantine|One extra step/)).toHaveCount(0);
  await expect(releasePage.getByRole("button", { name: /copy.*command/i })).toHaveCount(0);
  await expect(releasePage.locator('main a[download], main a[href*="updates.behu.sh/downloads/"], main a[href^="/download"]')).toHaveCount(0);
  await expect(releasePage.locator(".site-header").getByRole("link", { name: "Download", exact: true })).toHaveAttribute("href", `/download?from=${encodeURIComponent(`/releases/${current.slug}`)}&via=direct`);
  expect(await releasePage.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  )).toBe(false);
  await releasePage.screenshot({ path: testInfo.outputPath("installer-release.png"), fullPage: true, scale: "css" });
});

test("withdraws old release pages and their Terminal instructions", async ({ page }) => {
  for (const slug of ["0.1.0-alpha.1", "0.1.0-alpha.2", "0.1.0-alpha.3"]) {
    const response = await page.goto(`/releases/${slug}`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Nothing to install here." })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
    await expect(page.locator('a[download], a[href*="updates.behu.sh/downloads/"], a[href^="/download"]')).toHaveCount(0);
    await expect(page.getByText(/xattr|com\.apple\.quarantine|One extra step/)).toHaveCount(0);
    await page.getByRole("link", { name: "View all releases" }).click();
    await expect(page.getByRole("heading", { name: "Our first notarized alpha." })).toBeVisible();
  }
});

test("shows the complete public correspondence address on every legal route", async ({ page }) => {
  for (const route of ["/impressum", "/datenschutz", "/de/impressum", "/de/datenschutz"]) {
    await page.goto(route);
    const address = page.locator("address");
    await expect(address).toHaveCount(1);
    await expect(address).toBeVisible();
    await expect(address).toHaveText(
      `Clemens Kressmannc/o COCENTERKoppoldstr. 186551 Aichach${route.startsWith("/de/") ? "Deutschland" : "Germany"}`,
    );
    expect((await address.innerText()).split("\n")).toEqual([
      "Clemens Kressmann", "c/o COCENTER", "Koppoldstr. 1", "86551 Aichach",
      route.startsWith("/de/") ? "Deutschland" : "Germany",
    ]);
  }
});

test("publishes legal drafts without indexing placeholder identities", async ({
  page,
  request,
}) => {
  for (const path of [
    "/impressum",
    "/datenschutz",
    "/de/impressum",
    "/de/datenschutz",
  ]) {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(response.headers()["x-robots-tag"]).toBe("noindex, nofollow");
    expect(response.headers()["cache-control"]).toBe("no-store");
  }

  await page.goto("/impressum");
  await expect(page.getByRole("heading", { level: 1, name: "Legal notice" }))
    .toBeVisible();
  await expect(page.getByText("Draft with placeholders")).toHaveCount(0);
  await expect(page.getByText("DE455349278")).toBeVisible();
  await expect(page.getByText("Clemens Kressmann")).toBeVisible();
  await expect(page.getByText("c/o COCENTER")).toBeVisible();
  await expect(page.getByText("Koppoldstr. 1")).toBeVisible();
  await expect(page.getByText("86551 Aichach")).toBeVisible();
  await expect(page.getByRole("link", { name: "hello@clemii.com" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    "noindex, nofollow",
  );

  await page.goto("/datenschutz");
  // The way home sits where it does on blog pages; the footer switches language.
  await expect(page.locator("article > a.blog-back")).toHaveText("Home");
  await expect(page.getByRole("link", { name: "EN", exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 1, name: "Privacy policy" }),
  ).toBeVisible();
  await expect(page.getByText("3. Website access and technical logs"))
    .toBeVisible();
  await expect(page.getByText(/24 hours after expiry or revocation/))
    .toBeVisible();

  await page.locator("footer").getByRole("link", { name: "Deutsch" }).click();
  await expect(page).toHaveURL(/\/de\/datenschutz$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Datenschutzerklärung" }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await expect(page.getByText("Entwurf mit Platzhaltern")).toHaveCount(0);
  await page.locator("article > a.blog-back").click();
  await expect(page).toHaveURL(/\/de$/);
});

test("discloses the confirmed host and processing limits in both languages", async ({ page }) => {
  for (const language of ["en", "de"] as const) {
    const german = language === "de";
    await page.goto(german ? "/de/datenschutz" : "/datenschutz");
    const article = page.locator("article");
    await expect(article.getByText(/Hetzner Online GmbH, Industriestr\. 25, 91710 Gunzenhausen/)).toBeVisible();
    await expect(article.getByText(german ? /Serverstandort: Deutschland/ : /Server location: Germany/)).toBeVisible();
    await expect(article.getByText(german ? /Stand: 29\. Dezember 2026/ : /Last updated: 29 December 2026/)).toBeVisible();
    await expect(article.getByText(german ? /verschlüsselte Inhalt von Verified Messages liegt in einem nicht öffentlichen R2-Bucket in der EU/ : /encrypted content of Verified Messages is stored in a non-public R2 bucket in the EU/)).toBeVisible();
    await expect(article.getByText(german ? "10. Cookies, lokale Speicherung und Besuchszählung" : "10. Cookies, local storage and visit counting")).toBeVisible();
    await expect(article.getByText(german ? /kein Analyse-Skript in deinem Browser/ : /no analytics script in your browser/)).toBeVisible();
    await expect(article.getByText(german ? /gekürzt auf ihr Netz/ : /shortened to its network/)).toBeVisible();
    // The audio-to-text tool: the sound goes to clemii's own server, is kept nowhere there, and two events are counted.
    await expect(article.getByText(german ? /sendet dein Browser den Ton in kurzen Stücken an unseren Server/ : /your browser sends its sound in short pieces to our server/)).toBeVisible();
    await expect(article.getByText(german ? /schreibt nichts davon auf eine Festplatte oder in ein Protokoll/ : /writes none of them to disk or to a log/)).toBeVisible();
    await expect(article.locator('a[href="https://www.cloudflare.com/cloudflare-customer-dpa/"]')).toBeVisible();
    await expect(article.getByText(/iCloud Mail/)).toBeVisible();
    await expect(article.locator('a[href="https://www.apple.com/legal/privacy/"]')).toBeVisible();
    await expect(article.getByText(german ? /24 Stunden nach Ablauf oder Widerruf/ : /24 hours after expiry or revocation/)).toBeVisible();
    await expect(article.getByText(german ? /innerhalb von zwei Minuten/ : /within two minutes/)).toBeVisible();
    // Regular proof-database backups are bounded; other recovery copies are not promised.
    await expect(article.getByText(german ? /nach höchstens 9 Tagen automatisch gelöscht/ : /deleted automatically after at most 9 days/)).toBeVisible();
    await expect(article.getByText(german ? /keine feste Löschfrist/ : /no fixed erasure deadline/)).toBeVisible();
    // The optional ChatGPT connection: what leaves the Mac, to whom, and that clemii receives none of it.
    await expect(article.getByText(german ? "8. Optionale ChatGPT-Verbindung in der App" : "8. Optional ChatGPT connection in the app")).toBeVisible();
    await expect(article.getByText(german ? /dein gewählter Schreibstil mit seiner Kreativitätseinstellung, die Sprache und die Wörter aus deinem Wortschatz/ : /with your chosen writing style, its creativity setting, the language and the words in your vocabulary/)).toBeVisible();
    await expect(article.getByText(german ? /Der Betreiber von clemii erhält und speichert diese Inhalte nicht/ : /The operator of clemii does not receive or store this content/)).toBeVisible();
    await expect(article.locator('a[href="https://openai.com/policies/eu-privacy-policy/"]')).toBeVisible();
    // What clemii counts from update checks and downloads, and how to turn automatic checks off.
    await expect(article.getByText(german ? "7. Was clemii zählt" : "7. What clemii counts")).toBeVisible();
    await expect(article.getByText(german ? /sendet sie dabei die App-Version mit/ : /it sends the app version with the request/)).toBeVisible();
    await expect(article.getByText(german ? /Wir speichern nur Tagessummen/ : /We store only daily totals/)).toBeVisible();
    await expect(article.getByText(german ? /IP-Adressen und User-Agents werden nicht gespeichert/ : /IP addresses and User-Agents are not stored/)).toBeVisible();
    await expect(article.getByText(german ? /am Tagesende \(UTC\) gelöscht/ : /deleted when the day ends \(UTC\)/)).toBeVisible();
    await expect(article.getByText(german ? /werden nie dauerhaft gespeichert/ : /are never written to storage/)).toBeVisible();
    await expect(article.getByText(german ? /Summen trotzdem Wiederholungen enthalten/ : /totals can still include repeats/)).toBeVisible();
    await expect(article.getByText("defaults write com.decentralfreedom.clemii SUEnableAutomaticChecks -bool false")).toBeVisible();
    await expect(article.getByText(/\[Add|\[Hosting|must be documented before publication|vor Veröffentlichung die tatsächlich/)).toHaveCount(0);
    await page.goto(german ? "/de/impressum" : "/impressum");
    await expect(page.getByText(german ? /Umsatzsteuer-Identifikationsnummer gemäß § 27a UStG/ : /VAT identification number under Section 27a/)).toBeVisible();
    await expect(page.getByText(/A German tax number does not belong|Eine Steuernummer gehört nicht/)).toHaveCount(0);
  }
});

test("opens the optional verification story from the privacy section", async ({
  page,
}) => {
  await page.goto("/");
  const featureBadge = page.getByRole("link", {
    name: "Explore Verified Messages",
  });
  await expect(featureBadge).toContainText("Verified Messages");
  await featureBadge.click();
  await expect(page).toHaveURL(/\/verified-messages$/);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Make your voice more than a post.",
    }),
  ).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://clemii.com/verified-messages",
  );
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    "index, follow, max-image-preview:large",
  );
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(page.getByLabel("Illustrative Verified Message")).toBeVisible();
  await expect(page.getByText("Your audio stays on your Mac.")).toBeVisible();
  await expect(page.getByText(/Only your text and signed history travel/)).toBeVisible();
  await expect(page.getByText(/Decrypted in your browser. No audio attached/)).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    ),
  ).toBe(false);
});

test("keeps unavailable release routes out of search indexing", async ({ request }) => {
  for (const [path, status] of [
    ["/releases", 200],
    ["/releases/latest", 200],
    ["/releases/0.1.0-alpha.4", 200],
    ["/releases/0.1.0-alpha.5", 200],
    ["/releases/0.1.0-alpha.11", 200],
    ["/releases/0.1.0-alpha.12", 200],
    ["/releases/0.1.0-alpha.10", 200],
    ["/releases/0.1.0-alpha.9", 200],
    ["/releases/0.1.0-alpha.8", 200],
    ["/releases/0.1.0-alpha.7", 200],
    ["/releases/0.1.0-alpha.6", 200],
    // Every listed release, including the ones added after this test was written.
    ...releases.map((release) => [`/releases/${release.slug}`, 200] as const),
    ["/releases/0.1.0-alpha.2", 404],
    ["/releases/0.1.0-alpha.1", 404],
    ["/releases/unknown", 404],
  ] as const) {
    const response = await request.get(path);
    expect(response.status()).toBe(status);
    expect(response.headers()["x-robots-tag"]).toBe("noindex, nofollow");
    expect(response.headers()["cache-control"]).toBe("no-store");
  }
});

test("lists the corrected installer and retains the first notarized milestone", async ({ page }) => {
  await page.goto("/releases");
  await expect(page.getByRole("heading", { level: 1, name: "Release notes." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Our first notarized alpha." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "A clearer first step." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "An honest assistant." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "hush is now clemii." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No more password prompts." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "One sheet, one action." })).toBeVisible();
  for (const release of releases) await expect(page.getByRole("heading", { name: release.title })).toBeVisible();
  // The notes name the full public release as a future intention.
  await expect(page.getByText(/full public release/).first()).toBeVisible();
  await expect(page.locator("main ol > li")).toHaveCount(releases.length);
  await expect(page.getByRole("link", { name: "Open permanent page for 0.1 alpha 4" }))
    .toHaveAttribute("href", "/releases/0.1.0-alpha.4");
  await expect(page.getByText(/A smoother way into clemii|Your voice, typed privately/)).toHaveCount(0);
  await page.goto("/releases/latest");
  await expect(page.getByRole("heading", { level: 1, name: latestRelease!.title })).toBeVisible();
  await expect(page.getByText(new RegExp(`Build ${latestRelease!.build}\\b`))).toBeVisible();
});


test("LANDING-006 keeps each locally hosted artwork with its story and credit", async ({ page }, testInfo) => {
  // This traverses the whole illustrated page and captures two full compositions.
  test.slow();
  const externalImages: string[] = [];
  await page.route("**/*", async route => {
    const request = route.request();
    if (!new URL(request.url()).hostname.match(/^(127\.0\.0\.1|localhost)$/)) {
      if (request.resourceType() === "image") externalImages.push(request.url());
      await route.abort();
      return;
    }
    await route.continue();
  });
  await page.goto("/");
  const freedom = page.getByRole("region", { name: "Keep your mind yours." });
  const liberty = freedom.locator("figure");
  await expect(liberty.getByRole("link", { name: "Liberty Leading the People" })).toHaveCount(1);
  await expect(liberty.getByRole("img", { name: /Delacroix/ })).toHaveCount(1);

  const intelligence = page.getByRole("region", { name: "Intelligence on your terms." });
  const figure = intelligence.getByRole("figure");
  const artwork = figure.getByRole("img", { name: /geographer/i });
  const heading = intelligence.getByRole("heading", { name: "Intelligence on your terms." });
  await expect(figure.getByRole("link", { name: "The Geographer", exact: true })).toHaveAttribute("href", /commons\.wikimedia\.org\/wiki\/File:/);
  await expect(intelligence.getByRole("link", { name: "Liberty Leading the People" })).toHaveCount(0);

  for (const image of await page.locator(".vision-story img:not([alt=''])").all()) {
    await image.scrollIntoViewIfNeeded();
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    expect(await image.evaluate((el: HTMLImageElement) => new URL(el.currentSrc).origin)).toBe(new URL(page.url()).origin);
  }
  const companion = intelligence.getByRole("img", { name: /clemii thinking with you/ });
  await expect(companion).toBeVisible();
  await expect(page.getByRole("img", { name: /small clemii cameo/ })).toBeVisible();
  await expect(page.locator(".local-compute-mark")).toHaveCount(0);
  await expect(intelligence.getByText(/Local by default\. Online tasks still use the internet\./)).toBeVisible();
  await expect(intelligence.getByText(/Connect your own cloud AI plan\. You don't need it\./)).toBeVisible();
  await expect(page.getByRole("region", { name: "For minds of their own." })).toHaveCount(0);
  await expect(page.locator('img[src*="steve-jobs"]')).toHaveCount(0);
  await expect(page.locator(".clemii-mascot")).toHaveCount(0);
  for (const mascot of [companion, page.getByRole("img", { name: /small clemii cameo/ })]) {
    expect(await mascot.evaluate(el => el.closest("figure") !== null)).toBe(true);
    await expect(mascot.locator("img")).toBeVisible();
    await expect(mascot.locator("canvas")).toHaveCount(0);
  }
  await intelligence.scrollIntoViewIfNeeded();
  const artBox = (await artwork.boundingBox())!;
  const headingBox = (await heading.boundingBox())!;
  expect(artBox.width).toBeGreaterThan(140);
  expect(artBox.height).toBeGreaterThan(170);
  expect(headingBox.x).toBeGreaterThanOrEqual(0);
  expect(headingBox.x + headingBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(externalImages).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  const companionBox = (await companion.boundingBox())!;
  const windowBox = (await intelligence.locator(".intelligence-art").boundingBox())!;
  expect(companionBox.x).toBeGreaterThanOrEqual(windowBox.x);
  expect(companionBox.x + companionBox.width).toBeLessThanOrEqual(windowBox.x + windowBox.width);
  expect(companionBox.y + companionBox.height).toBeLessThanOrEqual(windowBox.y + windowBox.height);
  await expect(intelligence.getByRole("link", { name: "Explore the source" })).toHaveAttribute("href", "https://github.com/decentralfreedom/clemii");
  await page.getByRole("region", { name: "Think out loud." }).screenshot({ path: testInfo.outputPath("thought-artwork.png") });
  await intelligence.screenshot({ path: testInfo.outputPath("intelligence-artwork.png") });
});

test("LANDING-007 keeps the narrative and download usable when artwork fails", async ({ page, isMobile }) => {
  await page.route(/\/assets\/.*\.webp$/, route => route.abort());
  await page.goto("/");
  for (const name of ["Think out loud.", "Keep your mind yours.", "Intelligence on your terms.", "Reality has a copy problem.", "Give your words their story back."]) {
    const heading = page.getByRole("heading", { name });
    await heading.scrollIntoViewIfNeeded();
    await expect(heading).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "Explore Verified Messages" })).toBeVisible();
  const download = page.locator(".landing-download").first();
  await download.scrollIntoViewIfNeeded();
  await expect(download).toBeVisible();
  if (isMobile) await expect(download).toHaveAttribute("aria-haspopup", "dialog");
  else await expect(download).toHaveAttribute("href", "/download?from=%2F&via=direct");
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});

test("LANDING-VM-002 closes the visual story and links to the full proof explanation", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const chapter = page.getByRole("region", { name: "Reality has a copy problem." });
  await chapter.scrollIntoViewIfNeeded();
  const woodcut = chapter.getByRole("img", { name: /Printers setting type/ });
  await expect.poll(() => woodcut.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  await expect(chapter.getByRole("link", { name: "The printing press, 1568" })).toHaveAttribute("href", "https://commons.wikimedia.org/wiki/File:Buchdrucker-1568.png");
  await expect(chapter.getByText(/The internet gave everyone a voice/)).toBeVisible();
  await expect(chapter.getByRole("heading", { name: "Give your words their story back." })).toBeVisible();
  await expect(chapter.getByText("What’s verified?")).toHaveCount(0);
  await expect(chapter.getByText("Captured", { exact: true })).toHaveCount(0);
  await expect(chapter.locator(".provenance-resolution p")).toHaveCount(0);
  const question = chapter.locator(".noise-question");
  await expect(question).toHaveCSS("color", "rgb(17, 24, 39)");
  const questionBounds = (await question.boundingBox())!;
  expect(questionBounds.x).toBeGreaterThanOrEqual(0);
  expect(questionBounds.x + questionBounds.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  const bounds = (await chapter.boundingBox())!;
  const intelligence = (await page.locator(".story-intelligence").boundingBox())!;
  const faq = (await page.getByRole("heading", { name: "A few things to know." }).boundingBox())!;
  expect(bounds.y).toBeGreaterThanOrEqual(intelligence.y + intelligence.height);
  expect(faq.y).toBeGreaterThan(bounds.y + bounds.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await chapter.screenshot({ path: testInfo.outputPath("provenance-story.png") });
  const link = chapter.getByRole("link", { name: "Discover Verified Messages" });
  await link.focus();
  await expect(link).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/verified-messages$/);
  await expect(page.getByRole("heading", { name: "Make your voice more than a post." })).toBeVisible();
});

test("DOWNLOAD-005 the page a visitor lands on gives its downloads where the visitor came from, and keeps it nowhere", async ({ page, browser, isMobile }) => {
  test.skip(isMobile, "Phones get the handoff, not a download link");
  // Before the page's script runs, the prerendered link already carries the source, and only its domain.
  const response = await page.goto("/", { referer: "https://www.producthunt.com/posts/clemii?ref=abc" });
  expect(await response!.text()).toContain('href="/download?from=%2F&amp;via=producthunt.com"');
  const download = page.locator(".landing-download").first();
  await expect(download).toHaveAttribute("href", "/download?from=%2F&via=producthunt.com");
  // Nothing about it is kept in the browser, so the next page of this site does not know it:
  // its downloads carry no source, and the visit is not mistaken for a direct one.
  expect(await page.evaluate(() => [document.cookie, localStorage.length, sessionStorage.length])).toEqual(["", 0, 0]);
  await page.getByRole("link", { name: "Explore Verified Messages" }).click();
  await expect(page).toHaveURL(/\/verified-messages$/);
  await expect(page.getByRole("link", { name: "Download clemii", exact: true }).first()).toHaveAttribute("href", "/download?from=%2Fverified-messages");

  // A browser that asks not to be tracked gets no source.
  const declined = await browser.newContext({ extraHTTPHeaders: { "sec-gpc": "1" } });
  const declinedPage = await declined.newPage();
  await declinedPage.goto("/", { referer: "https://www.producthunt.com/" });
  await expect(declinedPage.locator(".landing-download").first()).toHaveAttribute("href", "/download?from=%2F");
  await declined.close();
});
