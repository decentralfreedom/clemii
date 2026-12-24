// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { expect, test, type Page } from "@playwright/test";

// Chromium's fake microphone: a real MediaStream with a periodic tone, granted without a prompt.
// WebKit has no fake device, so the live journeys run in the Chromium projects only.
test.use({
  launchOptions: [async ({ browserName, launchOptions }, use) => use(browserName === "chromium"
    ? { ...launchOptions, args: [...(launchOptions.args ?? []), "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] }
    : launchOptions), { scope: "worker" }],
  permissions: async ({ browserName, permissions }, use) => use(browserName === "chromium" ? [...(permissions ?? []), "microphone"] : permissions),
});

const pages = [
  { language: "en", path: "/mic-test", counterpart: "/de/mikrofon-test", title: "Mic Test for Mac: Check Your Microphone Online - clemii", heading: "Mic test", start: "Start mic test", stop: "Stop", device: "Microphone", meter: "Input level", record: "Record 10 s", stopRecording: "Stop recording", recorded: /s recorded/, play: "Play back", playing: "Playing your recording", monitor: "Hear yourself live", volume: "Volume", live: "Listening. Speak at your normal volume.", private: "No audio leaves your device", question: "Why is my microphone suddenly not working on my Mac?", faq: "Does the mic test work on a phone?" },
  { language: "de", path: "/de/mikrofon-test", counterpart: "/mic-test", title: "Mikrofon testen: Online-Mikrofontest, auch für den Mac", heading: "Mikrofon-Test", start: "Mikrofon testen", stop: "Stopp", device: "Mikrofon", meter: "Eingangspegel", record: "10 s aufnehmen", stopRecording: "Aufnahme beenden", recorded: /s aufgenommen/, play: "Anhören", playing: "Deine Aufnahme läuft", monitor: "Mich live hören", volume: "Lautstärke", live: "Läuft. Sprich in normaler Lautstärke.", private: "Kein Ton verlässt dein Gerät", question: "Warum funktioniert mein Mikrofon am Mac plötzlich nicht mehr?", faq: "Kann man das Mikrofon am Handy testen?" },
] as const;

/** Keeps every stream and audio context the page creates, so the test can see them released. */
async function observeAudio(page: Page) {
  await page.addInitScript(() => {
    const seen = window as unknown as { micStreams: MediaStream[]; micContexts: AudioContext[] };
    seen.micStreams = []; seen.micContexts = [];
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await getUserMedia(constraints);
      seen.micStreams.push(stream);
      return stream;
    };
    const Original = window.AudioContext;
    window.AudioContext = class extends Original {
      constructor(options?: AudioContextOptions) { super(options); seen.micContexts.push(this); }
    };
  });
}

const released = (page: Page) => page.evaluate(() => {
  const seen = window as unknown as { micStreams: MediaStream[]; micContexts: AudioContext[] };
  return {
    streams: seen.micStreams.length,
    live: seen.micStreams.flatMap((stream) => stream.getTracks()).filter((track) => track.readyState !== "ended").length,
    contexts: seen.micContexts.map((context) => context.state),
  };
});

for (const mic of pages) {
  test(`MIC-001 the ${mic.language} mic test shows a live level, lists the microphone, records, plays back and releases the microphone`, async ({ page, browserName }, testInfo) => {
    test.skip(browserName !== "chromium", "fake microphones exist in Chromium only");
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await observeAudio(page);
    const started = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/events/mic-test");
    await page.goto(mic.path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(mic.heading);
    await expect(page.getByText(mic.private)).toBeVisible();
    const meter = page.getByRole("meter", { name: mic.meter });
    await expect(meter).toHaveAttribute("aria-valuetext", /./);
    await expect(page.getByRole("button", { name: mic.record })).toBeDisabled();

    // The helper beside the status is decoration: hidden from assistive technology, small, and
    // never part of the status message. Going live must not move the tool's layout.
    const helper = page.locator(".mic-helper");
    await expect(helper).toHaveAttribute("aria-hidden", "true");
    const helperBox = await helper.boundingBox();
    expect(helperBox!.width).toBeGreaterThanOrEqual(32);
    expect(helperBox!.width).toBeLessThanOrEqual(40);
    await expect(page.getByRole("status").first().locator("img, .clemii-avatar")).toHaveCount(0);
    const deviceTop = () => page.locator(".mic-device").evaluate((element) => element.getBoundingClientRect().top + scrollY);
    await page.evaluate(() => document.fonts.ready);
    const idleTop = await deviceTop();

    await page.getByRole("button", { name: mic.start }).click();
    await expect(page.getByRole("status").first()).toContainText(mic.live);
    expect(await deviceTop()).toBe(idleTop);
    // A gentle pulse while listening, and none for visitors who ask for reduced motion.
    const pulse = () => helper.evaluate((element) => getComputedStyle(element, "::before").animationName);
    expect(await pulse()).toBe("mic-listening");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await pulse()).toBe("none");
    await page.emulateMedia({ reducedMotion: null });
    // The analytics event names the page only.
    const event = await started;
    expect(new URL(event.url()).search).toBe(`?page=${encodeURIComponent(mic.path)}`);
    expect(event.postData()).toBeNull();

    // The fake tone moves the meter above the floor, and its accessible value says so in words.
    await expect(meter).toHaveAttribute("aria-valuetext", /(peak|Spitze) -?\d+ dBFS/, { timeout: 10_000 });
    const picker = page.getByLabel(mic.device, { exact: true });
    await expect(picker).toBeEnabled();
    await expect.poll(() => picker.locator("option").count()).toBeGreaterThan(0);
    expect((await picker.locator("option").first().innerText()).trim()).not.toBe("");

    // Record a moment, play it back from memory, and let it finish.
    await page.getByRole("button", { name: mic.record }).click();
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: mic.stopRecording }).click();
    await expect(page.getByText(mic.recorded)).toBeVisible();
    await page.getByRole("button", { name: mic.play, exact: true }).click();
    await expect(page.getByText(mic.playing)).toBeVisible();
    await expect(page.getByText(mic.recorded)).toBeVisible({ timeout: 5_000 });

    // Hearing yourself is off until switched on; the volume follows it.
    const monitor = page.getByRole("switch", { name: mic.monitor });
    await expect(monitor).not.toBeChecked();
    await expect(page.getByLabel(mic.volume)).toBeDisabled();
    await monitor.check();
    await expect(page.getByLabel(mic.volume)).toBeEnabled();

    await page.screenshot({ path: testInfo.outputPath(`mic-test-${mic.language}-live.png`), fullPage: true, scale: "css" });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    }

    await page.getByRole("button", { name: mic.stop, exact: true }).click();
    await expect(page.getByRole("button", { name: mic.start })).toBeVisible();
    await expect.poll(() => released(page)).toEqual({ streams: 1, live: 0, contexts: ["closed"] });
    await expect(monitor).not.toBeChecked();

    // Leaving the page releases it too.
    await page.getByRole("button", { name: mic.start }).click();
    await expect(page.getByRole("status").first()).toContainText(mic.live);
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide")));
    await expect.poll(() => released(page)).toEqual({ streams: 2, live: 0, contexts: ["closed", "closed"] });
    expect(errors).toEqual([]);
  });
}

test("MIC-002 a blocked microphone explains how to allow it, in a dialog", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "fake microphones exist in Chromium only");
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
  });
  let events = 0;
  page.on("request", (request) => { if (new URL(request.url()).pathname === "/events/mic-test") events++; });
  await page.goto("/mic-test");
  await page.getByRole("button", { name: "Start mic test" }).click();
  await expect(page.getByText("Microphone access is blocked")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  const help = page.getByRole("button", { name: "How to allow access" });
  await help.click();
  const dialog = page.getByRole("dialog", { name: "Allow microphone access" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("System Settings > Privacy & Security > Microphone");
  await expect(dialog).toContainText("Safari > Settings");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(help).toBeFocused();
  expect(events).toBe(0);
});

test("MIC-003 both mic test pages are prerendered, indexable and described for search", async ({ browser, request }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    for (const mic of pages) {
      const response = await page.goto(`${test.info().project.use.baseURL}${mic.path}`);
      expect(response?.status()).toBe(200);
      await expect(page).toHaveTitle(mic.title);
      await expect(page.locator("html")).toHaveAttribute("lang", mic.language);
      await expect(page.locator("h1")).toHaveText(mic.heading);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /^index, follow/);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://clemii.com${mic.path}`);
      await expect(page.locator('link[hreflang="en"]')).toHaveAttribute("href", "https://clemii.com/mic-test");
      await expect(page.locator('link[hreflang="de"]')).toHaveAttribute("href", "https://clemii.com/de/mikrofon-test");
      await expect(page.locator('link[hreflang="x-default"]')).toHaveAttribute("href", "https://clemii.com/mic-test");
      // The guide is in the HTML itself, not drawn by script.
      await expect(page.getByRole("heading", { level: 2, name: mic.question })).toBeVisible();
      await expect(page.getByRole("heading", { level: 3, name: mic.faq })).toBeVisible();
      await expect(page.getByText(mic.private)).toBeVisible();
      await expect(page.getByRole("button", { name: mic.start })).toBeVisible();
      expect(await page.content()).not.toContain("—");
      await expect(page.getByRole("contentinfo").getByRole("link", { name: mic.language === "de" ? "English" : "Deutsch" })).toHaveAttribute("href", mic.counterpart);
    }
  } finally { await context.close(); }
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("<loc>https://clemii.com/mic-test</loc>");
  expect(sitemap).toContain("<loc>https://clemii.com/de/mikrofon-test</loc>");
});
